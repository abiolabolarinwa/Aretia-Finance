/**
 * "Continue with email": sign in with an email code and get a wallet, with no app to install and no recovery phrase. The wallets
 * are Privy embedded wallets: one Ethereum-style (an ordinary account, so perps signing works as with MetaMask) and one Solana.
 *
 * They join the app the same way an installed wallet does, so nothing else needs to know about email:
 * - the Ethereum one is announced through EIP-6963 and connected through the usual "aretia:connect-evm" request;
 * - the Solana one registers through the Wallet Standard and is connected through window.AretiaWallet.
 *
 * Off unless PUBLIC_PRIVY_APP_ID is set. Privy's library is loaded only when someone picks email, or when this device signed in
 * before, so other visitors download nothing.
 */
import {
  EMAIL_SESSION_KEY,
  EMAIL_WALLET_NAME,
  EMAIL_WALLET_RDNS,
  cleanCode,
  emailError,
  base58Decode,
  looksLikeEmail,
  signatureBytes,
  toBase64,
  wrapEvmProvider,
  isPrivyAppId,
  type Eip1193,
} from './walletEmailCore';
import { CONNECT_EVM_EVENT, DISCONNECT_EVM_EVENT } from './walletEvmConnect';

type PrivyMod = typeof import('@privy-io/js-sdk-core');
type PrivyClient = InstanceType<PrivyMod['default']>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type User = any;

const ICON =
  'data:image/svg+xml;base64,' +
  btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="#4f46e5"/><path d="M9 13h22v14H9z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><path d="M9.5 13.5 20 21l10.5-7.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg>');

interface WalletApi {
  connect(name: string, o?: { silent?: boolean }): Promise<unknown>;
  getState(): { connected?: boolean; walletName?: string | null };
  disconnect(): Promise<unknown>;
}
const aw = (): WalletApi | undefined => (window as unknown as { AretiaWallet?: WalletApi }).AretiaWallet;

const store = {
  get: (): boolean => {
    try {
      return localStorage.getItem(EMAIL_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  },
  set: (on: boolean): void => {
    try {
      if (on) localStorage.setItem(EMAIL_SESSION_KEY, '1');
      else localStorage.removeItem(EMAIL_SESSION_KEY);
    } catch {
      // not kept: the next visit signs in again
    }
  },
};

let appId = '';
let privyP: Promise<{ mod: PrivyMod; privy: PrivyClient }> | null = null;

/** One Privy client and its hidden secure frame, made the first time they are needed. */
function loadPrivy(): Promise<{ mod: PrivyMod; privy: PrivyClient }> {
  privyP ??= (async () => {
    const [mod, chains] = await Promise.all([import('@privy-io/js-sdk-core'), import('viem/chains')]);
    const privy = new mod.default({
      appId,
      storage: new mod.LocalStorage(),
      supportedChains: [chains.arbitrum, chains.mainnet, chains.base, chains.bsc, chains.polygon],
    });
    const frame = document.createElement('iframe');
    frame.src = privy.embeddedWallet.getURL();
    frame.style.display = 'none';
    frame.setAttribute('aria-hidden', 'true');
    frame.title = 'Email wallet';
    // Listen before the frame exists: its first "ready" message can arrive before onload fires, and a missed one left a
    // refresh waiting until the timeout.
    window.addEventListener('message', (e) => {
      if (!frame.contentWindow || e.source !== frame.contentWindow) return;
      try {
        privy.embeddedWallet.onMessage(typeof e.data === 'string' ? JSON.parse(e.data) : e.data);
      } catch {
        // not one of Privy's messages
      }
    });
    frame.onload = () => console.info('[email wallet] secure frame loaded');
    document.body.append(frame);
    if (frame.contentWindow) privy.setMessagePoster(frame.contentWindow as never);
    console.info('[email wallet] starting privy');
    await privy.initialize();
    console.info('[email wallet] privy initialised');
    return { mod, privy };
  })();
  // A sign-in service that never answers must not leave the person waiting forever.
  privyP = Promise.race([privyP, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 25_000))]);
  privyP.catch(() => (privyP = null));
  return privyP;
}

/** Makes sure the signed-in person has both wallets, creating whichever is missing. */
async function ensureWallets(mod: PrivyMod, privy: PrivyClient, user: User): Promise<User> {
  let u = user;
  if (!mod.getUserEmbeddedEthereumWallet(u)) u = (await privy.embeddedWallet.create({})).user;
  if (!mod.getUserEmbeddedSolanaWallet(u)) u = (await privy.embeddedWallet.createSolana()).user;
  return u;
}

let announced: { uuid: string; provider: Eip1193 } | null = null;
let solRegistered = false;

/** Puts both wallets where the app looks for wallets. Safe to call again. */
async function exposeWallets(mod: PrivyMod, privy: PrivyClient, user: User): Promise<void> {
  const ent = mod.getEntropyDetailsFromUser(user);
  if (!ent) throw new Error('wallet not ready');
  const eth = mod.getUserEmbeddedEthereumWallet(user);
  const sol = mod.getUserEmbeddedSolanaWallet(user);

  if (eth && !announced) {
    const inner = (await privy.embeddedWallet.getEthereumProvider({ wallet: eth, entropyId: ent.entropyId, entropyIdVerifier: ent.entropyIdVerifier })) as unknown as Eip1193;
    announced = { uuid: crypto.randomUUID(), provider: wrapEvmProvider(inner, eth.address) };
    const announce = (): void => {
      if (!announced) return;
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: Object.freeze({ info: { uuid: announced.uuid, name: EMAIL_WALLET_NAME, icon: ICON, rdns: EMAIL_WALLET_RDNS }, provider: announced.provider }),
        }),
      );
    };
    window.addEventListener('eip6963:requestProvider', announce);
    announce();
  }

  if (sol && !solRegistered) {
    solRegistered = true;
    const provider = await privy.embeddedWallet.getSolanaProvider(sol, ent.entropyId, ent.entropyIdVerifier);
    const chains = ['solana:mainnet'] as const;
    const account = Object.freeze({ address: sol.address, publicKey: base58Decode(sol.address), chains, features: ['solana:signTransaction', 'solana:signMessage'] as const });
    let accounts: (typeof account)[] = [];
    const listeners = new Set<(p: { accounts: (typeof account)[] }) => void>();
    const wallet = {
      version: '1.0.0' as const,
      name: EMAIL_WALLET_NAME,
      icon: ICON,
      chains,
      get accounts() {
        return accounts;
      },
      features: {
        'standard:connect': {
          version: '1.0.0',
          connect: async () => {
            accounts = [account];
            return { accounts };
          },
        },
        'standard:disconnect': {
          version: '1.0.0',
          disconnect: async () => {
            accounts = [];
            await signOut();
          },
        },
        'standard:events': {
          version: '1.0.0',
          on: (_ev: 'change', fn: (p: { accounts: (typeof account)[] }) => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
          },
        },
        'solana:signTransaction': {
          version: '1.0.0',
          supportedTransactionVersions: ['legacy', 0],
          signTransaction: async (...inputs: { transaction: Uint8Array }[]) =>
            Promise.all(
              inputs.map(async (i) => {
                const r = (await provider.request({ method: 'signTransaction', params: { transaction: i.transaction } })) as { signedTransaction: Uint8Array };
                return { signedTransaction: r.signedTransaction };
              }),
            ),
        },
        'solana:signMessage': {
          version: '1.0.0',
          signMessage: async (...inputs: { message: Uint8Array }[]) =>
            Promise.all(
              inputs.map(async (i) => {
                const r = (await provider.request({ method: 'signMessage', params: { message: toBase64(i.message) } })) as { signature: string };
                return { signedMessage: i.message, signature: signatureBytes(r.signature) };
              }),
            ),
        },
      },
    };
    const register = (api: { register(...w: unknown[]): unknown }): void => void api.register(wallet);
    window.addEventListener('wallet-standard:app-ready', (e) => register((e as CustomEvent).detail));
    window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
  }
}

/** Connects both wallets in the app (no prompts: signing in was the prompt). */
function connectBoth(): void {
  if (announced) window.dispatchEvent(new CustomEvent(CONNECT_EVM_EVENT, { detail: { uuid: announced.uuid, rdns: EMAIL_WALLET_RDNS } }));
  const w = aw();
  if (w && !w.getState().connected) void w.connect(EMAIL_WALLET_NAME).catch(() => undefined);
}

let signingOut = false;
async function signOut(): Promise<void> {
  if (signingOut) return;
  signingOut = true;
  store.set(false);
  try {
    const { privy } = await loadPrivy();
    const { user } = await privy.user.get();
    if (user) await privy.auth.logout({ userId: user.id });
  } catch {
    // the session ends with the page anyway
  }
  // Both halves go together: leaving one connected would be confusing.
  const w = aw();
  if (w?.getState().walletName === EMAIL_WALLET_NAME) void w.disconnect();
  window.dispatchEvent(new Event(DISCONNECT_EVM_EVENT));
  location.reload();
}

/** What happens once someone is signed in, by email or Google: both wallets made, connected, and Add money shown first. */
async function afterSignIn(mod: PrivyMod, privy: PrivyClient, signedIn: User): Promise<void> {
  const user = await ensureWallets(mod, privy, signedIn);
  await exposeWallets(mod, privy, user);
  store.set(true);
  connectBoth();
  // A new wallet is empty: show how to add money first.
  setTimeout(() => document.querySelector<HTMLElement>('[data-dash-deposit]')?.click(), 900);
}

// ---------------------------------------------------------------- Google

const isNative = (): boolean => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return !!cap?.isNativePlatform?.();
  } catch {
    return false;
  }
};

/**
 * Google sign-in. On the website Google sends the person back to this page. Google refuses to sign in inside apps, so in the Aretia
 * app the sign-in opens in the phone's browser and comes back through /oauth-return, which hands the answer to the app on
 * aretia://wallet/oauth (the same kind of link Phantom and Solflare use).
 */
async function startGoogle(): Promise<void> {
  const { privy } = await loadPrivy();
  const back = isNative() ? `${location.origin}/oauth-return?app=1` : `${location.origin}${location.pathname}`;
  const { url } = await privy.auth.oauth.generateURL('google', back);
  location.href = url;
}

function toast(text: string, kind: 'info' | 'error' = 'info'): () => void {
  injectCss();
  const t = el('div', `aem-toast${kind === 'error' ? ' aem-toast--err' : ''}`, text);
  t.setAttribute('role', 'status');
  document.body.append(t);
  const timer = kind === 'error' ? setTimeout(() => t.remove(), 7000) : undefined;
  return () => {
    clearTimeout(timer);
    t.remove();
  };
}

/** Finishes a Google sign-in from the answer Google sent back (on the page's own address, or through the app link). */
async function finishGoogle(params: URLSearchParams): Promise<void> {
  const code = params.get('privy_oauth_code');
  const state = params.get('privy_oauth_state');
  if (!code || !state) return;
  const done = toast('Signing you in…');
  try {
    const { mod, privy } = await loadPrivy();
    const session = await privy.auth.oauth.loginWithCode(code, state, 'google');
    await afterSignIn(mod, privy, session.user);
    done();
  } catch (e) {
    done();
    console.warn('[email wallet] Google sign-in failed', e);
    toast('Google sign-in did not work. Please try again.', 'error');
  }
}

/** The answer from Google, on this page's address: taken off the address bar straight away so a refresh does not reuse it. */
function takeGoogleAnswer(): void {
  const q = new URLSearchParams(location.search);
  if (!q.get('privy_oauth_code')) return;
  const clean = new URL(location.href);
  for (const k of ['privy_oauth_code', 'privy_oauth_state', 'privy_oauth_provider']) clean.searchParams.delete(k);
  history.replaceState(history.state, '', clean.pathname + clean.search + clean.hash);
  void finishGoogle(q);
}

interface AppPlugin {
  addListener(event: 'appUrlOpen', cb: (e: { url: string }) => void): unknown;
  getLaunchUrl?(): Promise<{ url?: string } | undefined>;
}

/** In the app: the answer arrives on aretia://wallet/oauth?... */
function listenForAppAnswer(): void {
  if (!isNative()) return;
  const app = (window as unknown as { Capacitor?: { Plugins?: { App?: AppPlugin } } }).Capacitor?.Plugins?.App;
  const take = (url?: string): void => {
    if (!url || !/^aretia:\/\/wallet\/oauth\b/.test(url)) return;
    void finishGoogle(new URL(url.replace(/^aretia:/, 'https:')).searchParams);
  };
  app?.addListener('appUrlOpen', (e) => take(e.url));
  void app?.getLaunchUrl?.().then((r) => take(r?.url)).catch(() => undefined);
}

// ---------------------------------------------------------------- the welcome screen

const GOOGLE_ICON =
  '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
const MAIL_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6.5h17v11h-17z"/><path d="M4 7l8 6 8-6"/></svg>';

/**
 * The not-connected screen becomes a welcome: the logo, one line, Google and email first, and a quiet link for people who already
 * have a wallet.
 */
/** Fills a box with the welcome: logo, one line, Google and email, and a quiet link for people who already have a wallet. */
function fillWelcome(box: HTMLElement, connectWallet: () => void): void {
  const brand = el('div', 'aew__brand');
  const logo = el('img');
  logo.src = '/assets/logo-mark.svg';
  logo.alt = '';
  logo.width = 72;
  logo.height = 63;
  brand.append(logo, el('span', 'aew__name', 'aretiafinance.com'));
  const title = el('h2', 'aew__title', 'Create. Launch. Trade. Earn');
  const actions = el('div', 'aew__actions');
  const google = el('button', 'aew__btn aew__btn--google');
  google.type = 'button';
  google.innerHTML = `${GOOGLE_ICON}<span>Continue with Google</span>`;
  google.addEventListener('click', () => {
    google.disabled = true;
    google.querySelector('span')!.textContent = 'Opening Google…';
    void startGoogle().catch((e) => {
      google.disabled = false;
      google.querySelector('span')!.textContent = 'Continue with Google';
      toast(emailError(e), 'error');
    });
  });
  const mail = el('button', 'aew__btn aew__btn--mail');
  mail.type = 'button';
  mail.innerHTML = `${MAIL_ICON}<span>Continue with email</span>`;
  mail.addEventListener('click', openSheet);
  actions.append(google, mail);
  const wallet = el('button', 'aew__link', 'Import existing wallet');
  wallet.type = 'button';
  wallet.addEventListener('click', connectWallet);
  const fine = el('p', 'aew__fine', 'By continuing you confirm you are 18 or older. Aretia never holds your keys: only you approve what your wallet signs.');
  box.append(brand, title, actions, wallet, fine);
}

/** How long a remembered wallet is given to reconnect before the welcome shows. */
const RESTORE_WAIT_MS = 10_000;

/** Someone may be coming back already signed in: a wallet or an email session is remembered on this device. */
function mayRestore(): boolean {
  try {
    return store.get() || !!localStorage.getItem('aretia:lastWalletName') || !!localStorage.getItem('aretia-evm-wallet');
  } catch {
    return false;
  }
}

/**
 * The not-connected screen becomes a welcome. On computers it sits in the page where "Connect your wallet" was. On phones and in the
 * app it is the whole screen, over the page and its bottom bar, as soon as the opening logo has gone; it leaves when a wallet connects.
 */
function drawWelcome(): void {
  const gate = document.querySelector<HTMLElement>('[data-gate]');
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!gate || !root || gate.hasAttribute('data-welcome')) return;
  injectCss();
  const oldConnect = gate.querySelector<HTMLElement>('[data-connect]');
  const connectWallet = (): void => (oldConnect ?? document.querySelector<HTMLElement>('.aw-connect-btn'))?.click();
  gate.setAttribute('data-welcome', '');
  gate.textContent = '';
  // The page's own Connect button is kept (hidden) so everything listening to it still works.
  if (oldConnect) {
    oldConnect.hidden = true;
    gate.append(oldConnect);
  }
  fillWelcome(gate, connectWallet);

  const screen = el('div', 'aew-screen');
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-label', 'Sign in to Aretia');
  fillWelcome(screen, connectWallet);
  document.body.append(screen);

  const html = document.documentElement;
  // A returning visitor is given a few seconds to be signed back in before the welcome shows.
  // Someone who was signed in on this device and refreshes stays on the page they were on while their wallet reconnects: the
  // full-screen sign-in is only for a device with nothing remembered, or right after signing out.
  let remembered = mayRestore();
  let wasConnected = root.dataset.connected === 'true';
  const sync = (): void => {
    const show = root.dataset.connected !== 'true' && !remembered;
    html.toggleAttribute('data-signin', show);
    // While a remembered wallet reconnects (a refresh, a pull to refresh), the welcome in the page stays out of sight too.
    html.toggleAttribute('data-restoring', root.dataset.connected !== 'true' && remembered);
  };
  // A wallet that has not come back after a while is not coming back on its own: the welcome shows then.
  if (remembered) setTimeout(() => { if (root.dataset.connected !== 'true') { remembered = false; sync(); } }, RESTORE_WAIT_MS);
  new MutationObserver(() => {
    const now = root.dataset.connected === 'true';
    // Connected, then not: signed out (or the wallet was disconnected), so the sign-in shows again.
    if (wasConnected && !now) remembered = false;
    wasConnected = now;
    sync();
  }).observe(root, { attributes: true, attributeFilter: ['data-connected'] });
  sync();
}

// ---------------------------------------------------------------- export keys

/**
 * Gets a wallet's private key the way Privy's own React library does ("client export"): a one-time key pair is made on this
 * device, Privy's secure page (hidden) is given its public half, and Privy returns the wallet key encrypted to it. Only this
 * device can open it; it is shown in the sheet and never sent anywhere.
 */
async function exportKey(chain: 'ethereum' | 'solana', tokenOverride?: string): Promise<void> {
  const { mod, privy } = await loadPrivy();
  const { user } = await privy.user.get();
  if (!user) throw new Error('signed out');
  const wallet = (chain === 'ethereum' ? mod.getUserEmbeddedEthereumWallet(user) : mod.getUserEmbeddedSolanaWallet(user)) as { id?: string | null; address: string } | null;
  if (!wallet?.id) throw new Error('no wallet');
  const token = tokenOverride ?? freshToken ?? (await privy.getAccessToken());
  try {
    // Which session and how long it lasts, never the token itself: helps tell an old or expired token from another problem.
    const c = JSON.parse(atob(token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sid?: string; exp?: number };
    console.info('[email wallet] export token', { kind: tokenOverride ? 'identity' : 'access', fresh: !!freshToken, sid: c.sid, expiresInS: c.exp ? c.exp - Math.floor(Date.now() / 1000) : null });
  } catch {
    // not readable; the export page will say so
  }
  if (!token) throw new Error('signed out');
  const origin = new URL(privy.embeddedWallet.getURL()).origin;
  const url = new URL(`/apps/${appId}/embedded-wallets/export`, origin);
  url.searchParams.set('v', '1-unified');
  url.searchParams.set('wallet_id', wallet.id);
  url.searchParams.set('mode', 'client-export');
  url.hash = new URLSearchParams({ token }).toString();
  const hpke = await import('./walletHpke');
  const me = hpke.newRecipient();
  const sealed = await new Promise<{ ciphertext: string; encapsulatedKey: string }>((ok, no) => {
    const frame = document.createElement('iframe');
    frame.style.display = 'none';
    frame.src = url.href;
    const done = (): void => {
      clearTimeout(timer);
      clearInterval(ask);
      window.removeEventListener('message', onMsg);
      frame.remove();
    };
    const onMsg = (e: MessageEvent): void => {
      const d = e.data as { type?: string; ciphertext?: string; encapsulatedKey?: string; error?: string } | null;
      if (e.origin !== origin || !d || typeof d !== 'object') return;
      if (d.type === 'CLIENT_EXPORT_RESPONSE' && d.ciphertext && d.encapsulatedKey) {
        done();
        ok({ ciphertext: d.ciphertext, encapsulatedKey: d.encapsulatedKey });
      } else if (d.type === 'CLIENT_EXPORT_ERROR') {
        done();
        console.warn('[email wallet] export error', d.error);
        no(new Error(d.error || 'export failed'));
      }
    };
    // Privy's page may still be starting when it reports loaded, so the request is repeated until it answers.
    let asks = 0;
    let ask: ReturnType<typeof setInterval> | undefined;
    const timer = setTimeout(() => (done(), no(new Error('timeout'))), 30_000);
    window.addEventListener('message', onMsg);
    frame.onload = () => {
      const send = (): void => {
        if (++asks > 10) return clearInterval(ask);
        frame.contentWindow?.postMessage({ type: 'CLIENT_EXPORT_REQUEST', recipientPublicKey: me.publicKey }, origin);
      };
      send();
      ask = setInterval(send, 1500);
    };
    document.body.append(frame);
  });
  showExport(chain, wallet.address, hpke.open(me, sealed.encapsulatedKey, sealed.ciphertext));
}

function showExport(chain: 'ethereum' | 'solana', address: string, key: string): void {
  const { box } = exportFrame(chain === 'ethereum' ? 'Ethereum wallet key' : 'Solana wallet key');
  box.append(el('p', 'aem__warn', 'This is your private key. Anyone who sees it can take everything in this wallet. Never share it or paste it into a website.'));
  box.append(el('p', 'aem__fine', `Wallet address (not the key): ${address}`));
  const k = el('button', 'aem__key', 'Tap to reveal your private key');
  k.type = 'button';
  let shown = false;
  k.addEventListener('click', () => {
    shown = !shown;
    k.textContent = shown ? key : 'Tap to reveal your private key';
    k.classList.toggle('is-shown', shown);
  });
  const copy = el('button', 'aem__go', 'Copy private key');
  copy.type = 'button';
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(key).then(
      () => (copy.textContent = 'Copied'),
      () => (copy.textContent = 'Could not copy: reveal it and copy by hand'),
    );
  });
  box.append(k, copy);
}

/** The token from the email code confirmation, used for the export straight after it. */
let freshToken: string | null = null;
/** Its identity token, tried when Privy refuses the access token ("Invalid JWT token provided"). */
let freshIdentity: string | null = null;

/** A sheet frame shared by the export steps. */
function exportFrame(title: string): { wrap: HTMLDivElement; box: HTMLDivElement; close: () => void } {
  injectCss();
  const wrap = el('div', 'aem');
  const box = el('div', 'aem__box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const head = el('div', 'aem__head');
  const x = el('button', 'aem__x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Close');
  head.append(el('h2', '', title), x);
  box.append(head);
  wrap.append(box);
  const close = (): void => wrap.remove();
  x.addEventListener('click', close);
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) close();
  });
  document.body.append(wrap);
  return { wrap, box, close };
}

/** Export keys, step 1: the warnings, two boxes to tick, then Acknowledge. */
function openExport(): void {
  const { box, close } = exportFrame('Export keys');
  const intro = el('p', '', 'Your private key is an unchangeable password for your wallet. If someone gets it, they can take everything in it.');
  const loud = el('p', 'aem__loud', 'DO NOT GIVE YOUR PRIVATE KEY TO ANYONE. Aretia will never ask for it.');
  const note = el('p', 'aem__note', 'Anything you do with this key in another app is not tracked by Aretia, so your portfolio and trades here may become incomplete.');
  const tick = (text: string): [HTMLLabelElement, HTMLInputElement] => {
    const l = el('label', 'aem__tick');
    const c = el('input');
    c.type = 'checkbox';
    l.append(el('span', '', text), c);
    return [l, c];
  };
  const [l1, c1] = tick('I understand that there is a high level of risk in exporting my private key');
  const [l2, c2] = tick('I understand that sharing my private key could result in permanent loss of funds');
  const go = el('button', 'aem__go', 'Acknowledge');
  go.type = 'button';
  go.disabled = true;
  const sync = (): void => void (go.disabled = !(c1.checked && c2.checked));
  c1.addEventListener('change', sync);
  c2.addEventListener('change', sync);
  go.addEventListener('click', () => {
    close();
    void confirmIdentity();
  });
  box.append(intro, loud, note, l1, l2, go);
}

/** Export keys, step 2: a fresh code to the person's email proves it is really them before a key is shown. */
async function confirmIdentity(): Promise<void> {
  const { box, close } = exportFrame('Confirm it is you');
  const msg = el('p', '', 'Getting ready…');
  const err = el('div', 'aem__err');
  box.append(msg, err);
  let email: string | null = null;
  let userId = '';
  try {
    const { privy } = await loadPrivy();
    const { user } = await privy.user.get();
    if (!user) throw new Error('signed out');
    userId = user.id;
    const accounts = (user as { linked_accounts?: { type: string; address?: string }[] }).linked_accounts ?? [];
    email = (user as { email?: { address?: string } | null }).email?.address ?? accounts.find((x) => x.type === 'email')?.address ?? null;
    console.info('[email wallet] export: confirm by', email ? 'email code' : 'google');
    if (!email) {
      // Signed in with Google only: Google already confirmed the person when they signed in, so go straight to the keys.
      close();
      chooseKey();
      return;
    }
    await privy.auth.email.sendCode(email);
  } catch (e) {
    msg.textContent = '';
    err.textContent = /signed out/.test(String((e as Error)?.message)) ? 'Sign in again to export your keys.' : 'The code could not be sent. Please try again.';
    return;
  }
  msg.textContent = `We sent a 6-digit code to ${email}. Enter it to see your keys.`;
  const input = el('input');
  input.inputMode = 'numeric';
  input.autocomplete = 'one-time-code';
  input.maxLength = 6;
  input.dataset.code = '';
  input.placeholder = '••••••';
  const go = el('button', 'aem__go', 'Confirm');
  go.type = 'button';
  const submit = async (): Promise<void> => {
    const code = cleanCode(input.value);
    if (code.length !== 6) return void (err.textContent = 'Enter the 6-digit code.');
    go.disabled = true;
    err.textContent = '';
    try {
      const { privy } = await loadPrivy();
      const session = await privy.auth.email.loginWithCode(email as string, code);
      if (session.user.id !== userId) throw new Error('other account');
      // Confirming the code starts a new Privy session; the export must use that session's token, not the one before it.
      freshToken = (session as { token?: string }).token ?? null;
      freshIdentity = (session as { identity_token?: string }).identity_token ?? null;
      close();
      chooseKey();
    } catch {
      go.disabled = false;
      err.textContent = 'That code did not work. Check it and try again.';
    }
  };
  go.addEventListener('click', () => void submit());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void submit();
  });
  box.insertBefore(input, err);
  box.insertBefore(go, err);
  input.focus();
}

/** Export keys, step 3: one button per wallet. */
function chooseKey(): void {
  const { box, close } = exportFrame('Export keys');
  const p = el('p', '', 'Choose which wallet key to see.');
  const err = el('div', 'aem__err');
  const btn = (label: string, chain: 'ethereum' | 'solana'): HTMLButtonElement => {
    const b = el('button', 'aem__go', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      b.disabled = true;
      err.textContent = '';
      void exportKey(chain)
        .catch((e) => {
          if (!/Invalid JWT/i.test(String((e as Error)?.message)) || !freshIdentity) throw e;
          console.info('[email wallet] access token refused, trying the identity token');
          return exportKey(chain, freshIdentity);
        })
        .then(close)
        .catch((e) => {
          b.disabled = false;
          const why = String((e as Error)?.message ?? e);
          console.warn('[email wallet] export failed', e);
          err.textContent = /signed out/.test(why) ? 'Sign in again to export your keys.' : `The export could not be opened (${why}). Please try again.`;
        });
    });
    return b;
  };
  box.append(p, btn('Ethereum wallet key', 'ethereum'), btn('Solana wallet key', 'solana'), err);
}

// ---------------------------------------------------------------- the sign-in sheet

const CSS = `
.aem{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(15,23,42,.45);padding:16px}
.aem__box{width:min(400px,100%);background:var(--color-bg,#fff);color:var(--color-strong,#0f172a);border-radius:18px;padding:22px;box-shadow:0 24px 60px -20px rgba(0,0,0,.4);display:grid;gap:12px;font:inherit}
.aem__head{display:flex;justify-content:space-between;align-items:center}
.aem__head h2{margin:0;font-size:18px}
.aem__x{border:0;background:none;font-size:22px;line-height:1;cursor:pointer;color:inherit;padding:4px 8px}
.aem p{margin:0;font-size:14px;color:var(--color-muted,#475569)}
.aem p.aem__sent{font-size:clamp(11px,3.3vw,14px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aem__link.aem__link--center{justify-self:center}
.aem input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--color-border,#cbd5e1);border-radius:12px;background:transparent;color:inherit}
.aem input[data-code]{letter-spacing:.4em;text-align:center;font-size:22px}
.aem__go{font:inherit;font-weight:600;font-size:15px;padding:12px;border:0;border-radius:12px;background:var(--color-brand,#4f46e5);color:#fff;cursor:pointer}
.aem__go[disabled]{opacity:.6;cursor:default}
.aem__link{font:inherit;font-size:13px;border:0;background:none;color:var(--color-brand,#4f46e5);cursor:pointer;padding:0;justify-self:start}
.aem__err{font-size:13px;color:#b91c1c}
.aem__warn{border-left:4px solid #d97706;padding:8px 10px;border-radius:8px;background:rgba(217,119,6,.12);font-size:13px!important;color:inherit!important}
.aem__key{font:inherit;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;text-align:center;word-break:break-all;padding:16px;border:1px dashed var(--color-border,#cbd5e1);border-radius:12px;background:var(--color-bg-alt,#f4f4f5);color:var(--color-muted,#64748b);cursor:pointer}
.aem__key.is-shown{color:inherit;text-align:left;border-style:solid}
.aem__fine{font-size:12px!important}
.aem p.aem__loud{color:#ef4444;font-weight:700}
.aem p.aem__note{color:#d97706}
.aem__tick{display:flex;align-items:center;justify-content:space-between;gap:14px;font-size:14px;cursor:pointer}
.aem__tick input{flex:none;width:22px;height:22px;padding:0;accent-color:var(--color-brand,#4f46e5);cursor:pointer}
.aem-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483001;max-width:min(92vw,420px);padding:12px 16px;border-radius:12px;background:#0f172a;color:#fff;font-size:14px;box-shadow:0 12px 30px -10px rgba(0,0,0,.5)}
.aem-toast--err{background:#991b1b}
.wapp__gate[data-welcome]{justify-items:center;gap:14px;text-align:center}
.aew__brand{display:grid;justify-items:center;gap:10px;margin-bottom:4px}
.aew__name{font-weight:600;font-size:15px;color:var(--color-brand,#4f46e5)}
.aew__title{margin:0;font-size:22px;line-height:1.2}
.aew__actions{display:grid;gap:10px;width:min(360px,100%);margin-top:6px}
.aew__btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:50px;padding:0 18px;font:inherit;font-size:16px;font-weight:600;border-radius:14px;cursor:pointer}
.aew__btn[disabled]{opacity:.7;cursor:default}
.aew__btn--google{background:#fff;color:#1f2937;border:1px solid #dadce0}
.aew__btn--mail{background:var(--color-brand,#4f46e5);color:#fff;border:0}
.aew__link{font:inherit;font-size:14px;font-weight:600;border:0;background:none;color:var(--color-brand,#4f46e5);cursor:pointer;padding:6px}
.aew__fine{margin:4px 0 0;max-width:40ch;font-size:12px;color:var(--color-muted,#64748b)}
.wapp__gate[data-welcome]{background:radial-gradient(90% 55% at 50% 0%,color-mix(in srgb,var(--color-brand,#4f46e5) 16%,transparent),transparent 70%),var(--color-bg)}

html[data-restoring] .wapp__gate[data-welcome]{visibility:hidden}
.aew-screen{display:none}
@media (max-width:720px){
  html[data-signin] .aew-screen{position:fixed;inset:0;z-index:300;display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;padding:40px 24px calc(32px + env(safe-area-inset-bottom));background:radial-gradient(100% 60% at 50% 0%,color-mix(in srgb,var(--color-brand,#4f46e5) 22%,transparent),transparent 70%),var(--color-bg,#fff);color:var(--color-strong,#0f172a);overflow:auto}
  html[data-signin] .aew-screen .aew__brand{margin-bottom:auto;padding-top:8vh}
  html[data-signin] .aew-screen .aew__brand img{width:96px;height:auto}
  html[data-signin] .aew-screen .aew__title{font-size:28px;max-width:16ch}
  html[data-signin] body{overflow:hidden}
}
@media (max-width:720px){.wapp__gate[data-welcome]{min-height:calc(100dvh - 190px);align-content:center;padding:28px 20px}.aew__title{font-size:26px}}
}
@media (max-width:720px){.aem{place-items:end center;padding:0}.aem__box{width:100%;border-radius:18px 18px 0 0;padding-bottom:calc(22px + env(safe-area-inset-bottom))}}
`;

function injectCss(): void {
  if (document.getElementById('aem-css')) return;
  const st = document.createElement('style');
  st.id = 'aem-css';
  st.textContent = CSS;
  document.head.append(st);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function openSheet(): void {
  if (document.querySelector('.aem')) return;
  injectCss();
  // Start loading Privy while the person types.
  void loadPrivy().catch(() => undefined);

  const wrap = el('div', 'aem');
  const box = el('div', 'aem__box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', 'aem-title');
  wrap.append(box);
  const close = (): void => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) close();
  });

  let email = '';
  const head = (title: string): void => {
    box.textContent = '';
    const h = el('div', 'aem__head');
    const t = el('h2', '', title);
    t.id = 'aem-title';
    const x = el('button', 'aem__x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', close);
    h.append(t, x);
    box.append(h);
  };

  const askEmail = (said = ''): void => {
    head('Continue with email');
    const p = el('p', '', 'We send you a code. Your wallet is made for you; there is nothing to install and no recovery phrase to write down.');
    const form = el('form');
    form.style.display = 'grid';
    form.style.gap = '12px';
    const input = el('input');
    input.type = 'email';
    input.autocomplete = 'email';
    input.inputMode = 'email';
    input.placeholder = 'you@example.com';
    input.setAttribute('aria-label', 'Email address');
    input.value = email;
    const err = el('div', 'aem__err', said);
    const go = el('button', 'aem__go', 'Send code');
    go.type = 'submit';
    const fine = el('p', 'aem__fine', 'Sign-in and wallets are provided by Privy. Only you can approve what your wallet signs.');
    form.append(input, err, go);
    box.append(p, form, fine);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      email = input.value.trim();
      if (!looksLikeEmail(email)) {
        err.textContent = 'Enter a full email address.';
        return;
      }
      go.disabled = true;
      go.textContent = 'Sending…';
      err.textContent = '';
      void (async () => {
        try {
          const { privy } = await loadPrivy();
          await privy.auth.email.sendCode(email);
          askCode();
        } catch (x) {
          go.disabled = false;
          go.textContent = 'Send code';
          err.textContent = emailError(x);
        }
      })();
    });
    setTimeout(() => input.focus(), 30);
  };

  const askCode = (): void => {
    head('Enter your code');
    const p = el('p', 'aem__sent', `6-digit code sent to ${email}`);
    p.title = email;
    const form = el('form');
    form.style.display = 'grid';
    form.style.gap = '12px';
    const input = el('input');
    input.setAttribute('data-code', '');
    input.inputMode = 'numeric';
    input.autocomplete = 'one-time-code';
    input.setAttribute('aria-label', 'Code');
    input.maxLength = 12;
    const err = el('div', 'aem__err');
    const go = el('button', 'aem__go', 'Continue');
    go.type = 'submit';
    const again = el('button', 'aem__link aem__link--center', 'Use a different email');
    again.type = 'button';
    again.addEventListener('click', () => askEmail());
    form.append(input, err, go);
    box.append(p, form, again);
    input.addEventListener('input', () => {
      input.value = cleanCode(input.value);
      if (input.value.length === 6) form.requestSubmit();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = cleanCode(input.value);
      if (code.length !== 6) {
        err.textContent = 'Enter the 6 digits from the email.';
        return;
      }
      go.disabled = true;
      go.textContent = 'Signing in…';
      err.textContent = '';
      void (async () => {
        try {
          const { mod, privy } = await loadPrivy();
          const session = await privy.auth.email.loginWithCode(email, code);
          go.textContent = 'Setting up your wallet…';
          await afterSignIn(mod, privy, session.user);
          close();
        } catch (x) {
          go.disabled = false;
          go.textContent = 'Continue';
          err.textContent = emailError(x);
        }
      })();
    });
    setTimeout(() => input.focus(), 30);
  };

  document.body.append(wrap);
  askEmail();
}

/** Called once by the wallet page. */
export function initEmailWallet(id: unknown): void {
  if (!isPrivyAppId(id)) return;
  appId = id.trim();
  // The Connect picker shows "Continue with email" when this is here (public/assets/wallet/wallet.js).
  (window as unknown as { AretiaEmailLogin?: unknown }).AretiaEmailLogin = { open: openSheet, signOut: () => void signOut(), signedIn: () => store.get(), exportKeys: openExport };
  drawWelcome();
  listenForAppAnswer();
  if (new URLSearchParams(location.search).get('privy_oauth_code')) return takeGoogleAnswer();
  if (!store.get()) return;
  // A returning visitor: bring the wallets back without asking again. Each step is logged, so a restore that fails can be read in the console.
  const t0 = performance.now();
  const log = (step: string, detail?: unknown): void => console.info(`[email wallet] ${step} +${Math.round(performance.now() - t0)}ms`, detail ?? '');
  void (async () => {
    try {
      log('restoring');
      const { mod, privy } = await loadPrivy();
      log('privy ready');
      const { user } = await privy.user.get();
      log(user ? 'session found' : 'no session');
      if (!user) return store.set(false);
      await exposeWallets(mod, privy, user);
      log('wallets ready');
      connectBoth();
      log('connected');
    } catch (e) {
      console.warn('[email wallet] restore failed', e);
    }
  })();
}
