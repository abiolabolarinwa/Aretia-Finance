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
import { LAUNCH_HERO_HTML } from '../lib/launchHero';
import { forgetPerpsAccount } from './walletPerpsFlag';
import { signedInHere, signedOutHere } from './walletSigninAlert';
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
  isPlainText,
  wrapEvmProvider,
  isPrivyAppId,
  type Eip1193,
} from './walletEmailCore';
import { restoreWithRetries, waitOrBack } from './emailRestore';
import { SignRefused, solanaRefusal } from '../swings/wallet/signGuard';
import { CONNECT_EVM_EVENT, DISCONNECT_EVM_EVENT, readSaved } from './walletEvmConnect';

type PrivyMod = typeof import('@privy-io/js-sdk-core');
type PrivyClient = InstanceType<PrivyMod['default']>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type User = any;

const ICON =
  'data:image/svg+xml;base64,' +
  btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="#2563eb"/><path d="M9 13h22v14H9z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><path d="M9.5 13.5 20 21l10.5-7.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg>');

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
    const [mod, chains] = await Promise.all([import('@privy-io/js-sdk-core'), import('./walletEmailChains')]);
    const privy = new mod.default({
      appId,
      storage: new mod.LocalStorage(),
      supportedChains: [
        chains.arbitrum,
        chains.mainnet,
        chains.base,
        chains.bsc,
        chains.polygon,
        // Robinhood Chain through a public node: Privy may not run one for it.
        { ...chains.robinhood, rpcUrls: { ...chains.robinhood.rpcUrls, privyWalletOverride: { http: ['https://robinhood-rpc.publicnode.com'] } } },
      ],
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
  // A failed start is made again next time. A slow one is kept: the next try joins it, instead of starting a second client beside it.
  const started = privyP;
  started.catch(() => {
    if (privyP === started) privyP = null;
  });
  // A sign-in service that never answers must not leave the person waiting forever.
  return Promise.race([started, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 25_000))]);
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
    const provider = await privy.embeddedWallet.getSolanaProvider(sol, ent.entropyId, ent.entropyIdVerifier).catch((e: unknown) => {
      solRegistered = false; // not registered after all: the next try does it
      throw e;
    });
    // Speed (owner 2026-12-19): connect the secure frame and load the key now, not on the first signature, which otherwise waits
    // for it (and after a refresh could time out). Again when the tab comes back after a while. Errors are left to the real request.
    const warm = (): void => {
      void privy
        .getAccessToken()
        .then((token) => (token ? (provider as unknown as { prepare?: (t: string) => Promise<void> }).prepare?.(token) : undefined))
        .catch(() => undefined);
    };
    warm();
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) warm();
    });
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
                // It signs without a pop-up, so a transaction that hands over the wallet is refused here (signGuard.ts).
                const { VersionedTransaction } = await import('@solana/web3.js');
                let why: string | null;
                try {
                  why = solanaRefusal(VersionedTransaction.deserialize(i.transaction));
                } catch {
                  why = 'the transaction cannot be read';
                }
                if (why) throw new SignRefused(why);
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
                if (!isPlainText(i.message)) throw new SignRefused('it is not a readable message');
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
/** Signed in or out by hand on this page: a restore still being tried steps aside. */
let byHand = false;
async function signOut(): Promise<void> {
  if (signingOut) return;
  signingOut = true;
  byHand = true;
  store.set(false);
  // The username session goes with the sign-out (src/profile/client.ts keeps it on this device).
  try {
    localStorage.removeItem('aretia-profile-session-v1');
  } catch {
    // nothing saved
  }
  try {
    const { privy } = await loadPrivy();
    const { user } = await privy.user.get();
    if (user) await signedOutHere(() => privy.getAccessToken());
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
async function afterSignIn(mod: PrivyMod, privy: PrivyClient, signedIn: User, isNew: boolean): Promise<void> {
  byHand = true;
  // Remembered from here, not once the wallets are ready: a refresh during the set-up carries on with it instead of asking again.
  store.set(true);
  // The account's other phones hear about a device it was never used on.
  void signedInHere(() => privy.getAccessToken(), true);
  const user = await ensureWallets(mod, privy, signedIn);
  // Private user record (api/_records.ts) for email and Google sign-in alike; the server keeps the email only if Privy confirms it.
  {
    const accs = ((user as unknown as { linked_accounts?: { type?: string; address?: string; email?: string; chain_type?: string }[] }).linked_accounts ?? []);
    const mail = accs.find((a) => a.type === 'email')?.address ?? accs.find((a) => a.type === 'google_oauth')?.email ?? null;
    for (const a of accs) if (a.type === 'wallet' && a.address && (a.chain_type === 'ethereum' || a.chain_type === 'solana')) void import('../lib/records').then((r) => r.recordWallet(a.address, a.chain_type === 'solana' ? 'solana' : 'evm', mail));
  }
  await exposeWallets(mod, privy, user);
  connectBoth();
  // A new wallet is empty: show how to add money first. Someone coming back is left where they were.
  if (isNew) setTimeout(() => document.querySelector<HTMLElement>('[data-dash-deposit]')?.click(), 900);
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
    await afterSignIn(mod, privy, session.user, session.is_new_user === true);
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
function fillWelcome(box: HTMLElement, connectWallet: () => void, browse?: () => void): void {
  const brand = el('div', 'aew__brand');
  const logo = el('img');
  logo.src = '/assets/logo-mark-white-inside.svg';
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
  const wallet = el('button', 'aew__link', 'Import wallet');
  wallet.type = 'button';
  wallet.addEventListener('click', connectWallet);
  const fine = el('p', 'aew__fine', 'By continuing you confirm you are 18 or older. Aretia never holds your keys: only you approve what your wallet signs.');
  const more = el('div', 'aew__more');
  more.append(wallet);
  box.append(brand, showcase(), title, actions, more);
  // "Look around first" was removed (owner 2026-12-14): signing in is the way in.
  void browse;
  box.append(fine);
}

/**
 * Phones: what Aretia does, in four cards that slide by themselves (and by a swipe) between the logo and the sign-in buttons, so the
 * first screen a new person sees is not an empty space. Still for people who ask for less motion; hidden on wider screens.
 */
function showcase(): HTMLElement {
  const slides: [string, string, string][] = [
    ['All crypto. One app.', 'Thousands of tokens on 7 networks, with live charts.', '<svg viewBox="0 0 120 64" aria-hidden="true"><path d="M4 52 L22 40 L36 46 L52 26 L66 32 L82 14 L98 22 L116 6" fill="none" stroke="#22c55e" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 52 L22 40 L36 46 L52 26 L66 32 L82 14 L98 22 L116 6 V64 H4 Z" fill="rgba(34,197,94,.16)"/></svg>'],
    ['Launch a token in minutes', 'Name it, set the supply, and it is live.', '<svg viewBox="0 0 120 64" aria-hidden="true"><circle cx="60" cy="32" r="26" fill="rgba(59,130,246,.22)"/><path d="M60 12c8 6 11 15 9 26l-9 8-9-8c-2-11 1-20 9-26z" fill="#60a5fa"/><circle cx="60" cy="28" r="4" fill="#fff"/><path d="M51 38l-7 6 9 1M69 38l7 6-9 1" fill="#3b82f6"/></svg>'],
    ['Pay anyone by @username', 'No long addresses. Friends pay you in seconds.', '<svg viewBox="0 0 120 64" aria-hidden="true"><rect x="14" y="14" width="92" height="36" rx="18" fill="rgba(59,130,246,.22)"/><circle cx="34" cy="32" r="11" fill="#3b82f6"/><text x="52" y="38" font-size="16" font-weight="700" fill="#fff" font-family="system-ui,sans-serif">@you</text></svg>'],
    ['Gift dollars, instantly', 'Send a USDC GiftCard, even to friends new to Aretia.', '<svg viewBox="0 0 120 64" aria-hidden="true"><rect x="30" y="10" width="64" height="42" rx="8" fill="#b8860b" transform="rotate(-8 62 31)"/><rect x="26" y="14" width="64" height="42" rx="8" fill="#3b82f6"/><text x="34" y="44" font-size="14" font-weight="700" fill="#fff" font-family="system-ui,sans-serif">$100</text><path d="M58 14v42" stroke="#fde68a" stroke-width="3"/></svg>'],
  ];
  const wrap = el('div', 'aew-show');
  wrap.setAttribute('aria-roledescription', 'carousel');
  wrap.setAttribute('aria-label', 'What you can do with Aretia');
  const track = el('div', 'aew-show__track');
  const dots = el('div', 'aew-show__dots');
  slides.forEach(([t, d, pic], i) => {
    const card = el('div', 'aew-show__card');
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', `${i + 1} of ${slides.length}: ${t}`);
    const art = el('div', 'aew-show__art');
    art.innerHTML = pic;
    card.append(art, el('strong', 'aew-show__t', t), el('span', 'aew-show__d', d));
    track.append(card);
    const dot = el('button', 'aew-show__dot');
    dot.type = 'button';
    dot.setAttribute('aria-label', `Show ${t}`);
    dot.addEventListener('click', () => go(i));
    dots.append(dot);
  });
  wrap.append(track, dots);
  let at = 0;
  const mark = (): void => [...dots.children].forEach((d, i) => d.setAttribute('aria-current', String(i === at)));
  const go = (i: number): void => {
    at = (i + slides.length) % slides.length;
    track.scrollTo({ left: at * track.clientWidth, behavior: 'smooth' });
    mark();
  };
  track.addEventListener('scroll', () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    if (i !== at) {
      at = i;
      mark();
    }
  }, { passive: true });
  mark();
  let paused = false;
  track.addEventListener('pointerdown', () => (paused = true));
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const timer = window.setInterval(() => {
      if (!wrap.isConnected) return window.clearInterval(timer);
      if (!paused && !document.hidden && track.clientWidth > 0) go(at + 1);
    }, 4000);
  }
  return wrap;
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
  fillWelcome(screen, connectWallet, () => { browsing = true; sync(); });
  // The launch hero (src/lib/launchHero.ts): the same as the screen drawn with the page, so the hand-over does not change the look.
  screen.insertAdjacentHTML('afterbegin', LAUNCH_HERO_HTML);
  document.body.append(screen);

  const html = document.documentElement;
  // A returning visitor is given a few seconds to be signed back in before the welcome shows.
  // Someone who was signed in on this device and refreshes stays on the page they were on while their wallet reconnects: the
  // full-screen sign-in is only for a device with nothing remembered, or right after signing out.
  let remembered = mayRestore();
  let wasConnected = root.dataset.connected === 'true';
  let browsing = false;
  const sync = (): void => {
    const show = root.dataset.connected !== 'true' && !remembered && !browsing;
    // Signed out with nothing to restore: no perps account from an earlier visit may stay on this device (it showed someone's positions).
    if (root.dataset.connected !== 'true' && !remembered) forgetPerpsAccount();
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
  // Something that needs a wallet (Buy, Sell) was tapped while looking around: the sign-in comes back.
  window.addEventListener(ASK_SIGNIN_EVENT, () => { browsing = false; remembered = false; sync(); });
  sync();
  // The sign-in screen drawn with the page (index.astro) gives way to this one; a button tapped on it in the meantime is tapped here.
  const tap = (window as unknown as { __aewTap?: string }).__aewTap;
  document.querySelector('.aew-boot')?.remove();
  html.removeAttribute('data-signin-boot');
  const cls = { google: '.aew__btn--google', mail: '.aew__btn--mail', wallet: '.aew__link:not(.aew__link--quiet)', look: '.aew__link--quiet' }[tap ?? ''];
  if (cls && show()) screen.querySelector<HTMLElement>(cls)?.click();
  function show(): boolean {
    return html.hasAttribute('data-signin');
  }
}

/** Asks for the sign-in screen (fired by pages when a signed-out visitor taps something that needs a wallet). */
export const ASK_SIGNIN_EVENT = 'aretia-ask-signin';

// ---------------------------------------------------------------- export keys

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
    chooseKey();
  });
  box.append(intro, loud, note, l1, l2, go);
}

/** Export keys, step 2: one button per wallet. */
function chooseKey(): void {
  // Privy only allows key export through its React library, so the keys are shown on Aretia's small /keys page, which uses it.
  const { box } = exportFrame('Export keys');
  const p = el('p', '', 'Choose which wallet key to see. It opens on a secure Aretia page, with a copy button.');
  const btn = (label: string, chain: 'ethereum' | 'solana'): HTMLAnchorElement => {
    const b = el('a', 'aem__go', label);
    b.href = `/keys/?chain=${chain}`;
    b.style.textAlign = 'center';
    b.style.textDecoration = 'none';
    return b;
  };
  box.append(p, btn('Ethereum wallet key', 'ethereum'), btn('Solana wallet key', 'solana'));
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
.aem__link[disabled]{opacity:.6;cursor:default}
.aem input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--color-border,#cbd5e1);border-radius:12px;background:transparent;color:inherit}
.aem input[data-code]{letter-spacing:.4em;text-align:center;font-size:22px}
.aem__go{font:inherit;font-weight:600;font-size:15px;padding:12px;border:0;border-radius:12px;background:var(--color-brand,#2563eb);color:#fff;cursor:pointer}
.aem__go[disabled]{opacity:.6;cursor:default}
.aem__link{font:inherit;font-size:13px;border:0;background:none;color:var(--color-brand,#2563eb);cursor:pointer;padding:0;justify-self:start}
.aem__err{font-size:13px;color:#b91c1c}
.aem__warn{border-left:4px solid #d97706;padding:8px 10px;border-radius:8px;background:rgba(217,119,6,.12);font-size:13px!important;color:inherit!important}
.aem__key{font:inherit;font-family:var(--font-mono,ui-monospace),Menlo,Consolas,monospace;font-size:13px;text-align:center;word-break:break-all;padding:16px;border:1px dashed var(--color-border,#cbd5e1);border-radius:12px;background:var(--color-bg-alt,#f4f4f5);color:var(--color-muted,#64748b);cursor:pointer}
.aem__key.is-shown{color:inherit;text-align:left;border-style:solid}
.aem__fine{font-size:12px!important}
.aem p.aem__loud{color:#ef4444;font-weight:700}
.aem p.aem__note{color:#d97706}
.aem__tick{display:flex;align-items:center;justify-content:space-between;gap:14px;font-size:14px;cursor:pointer}
.aem__tick input{flex:none;width:22px;height:22px;padding:0;accent-color:var(--color-brand,#2563eb);cursor:pointer}
.aem-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483001;max-width:min(92vw,420px);padding:12px 16px;border-radius:12px;background:#0f172a;color:#fff;font-size:14px;box-shadow:0 12px 30px -10px rgba(0,0,0,.5)}
.aem-toast--err{background:#991b1b}
.wapp__gate[data-welcome]{justify-items:center;gap:14px;text-align:center}
.aew__brand{display:grid;justify-items:center;gap:10px;margin-bottom:4px}
.aew__name{font-weight:600;font-size:15px;color:var(--color-brand,#2563eb)}
.aew__title{margin:0;font-size:22px;line-height:1.2}
.aew__actions{display:grid;gap:10px;width:min(360px,100%);margin-top:6px}
.aew__btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:50px;padding:0 18px;font:inherit;font-size:16px;font-weight:600;border-radius:14px;cursor:pointer}
.aew__btn[disabled]{opacity:.7;cursor:default}
.aew__btn--google{background:#fff;color:#1f2937;border:1px solid #dadce0}
.aew__btn--mail{background:var(--color-brand,#2563eb);color:#fff;border:0}
.aew__link{font:inherit;font-size:14px;font-weight:600;border:0;background:none;color:var(--color-brand,#2563eb);cursor:pointer;padding:6px}
.aew__link--quiet{color:#9ca3af;font-weight:500}.aew__fine{margin:4px 0 0;max-width:40ch;font-size:12px;color:var(--color-muted,#64748b)}
.wapp__gate[data-welcome]{background:radial-gradient(90% 55% at 50% 0%,color-mix(in srgb,var(--color-brand,#2563eb) 16%,transparent),transparent 70%),var(--color-bg)}

html[data-restoring] .wapp__gate[data-welcome]{visibility:hidden}
.aew-screen{display:none}
.aew-show{display:none;gap:14px;width:100%;max-width:360px}
.aew-show__track{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.aew-show__track::-webkit-scrollbar{display:none}
.aew-show__card{flex:0 0 100%;display:grid;justify-items:center;gap:8px;scroll-snap-align:center;padding:4px 8px}
.aew-show__art{display:grid;place-items:center;width:100%;height:120px;border-radius:22px;background:linear-gradient(160deg,rgba(59,130,246,.22),rgba(59,130,246,.04));border:1px solid rgba(59,130,246,.28)}
.aew-show__art svg{width:150px;height:80px}
.aew-show__t{font-size:18px;color:#fff}
.aew-show__d{font-size:14px;line-height:1.4;color:#a1a1aa;max-width:28ch}
.aew-show__dots{display:flex;justify-content:center;gap:8px}
.aew-show__dot{width:7px;height:7px;padding:0;border:0;border-radius:999px;background:#3f3f46;cursor:pointer;transition:width .25s ease,background .25s ease}
.aew-show__dot[aria-current='true']{width:22px;background:#3b82f6}
/* The full launch screen on phones is styled in src/lib/launchHero.ts (LAUNCH_CSS, in the page head). */
@media (max-width:720px){html[data-signin] body{overflow:hidden}}
@keyframes aew-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@media (prefers-reduced-motion:reduce){.aew-show__art svg{animation:none!important}}
@media (max-width:720px){.wapp__gate[data-welcome]{min-height:calc(100dvh - 190px);align-content:center;padding:28px 20px}.aew__title{font-size:26px}.wapp[data-view='dashboard'] .wapp__gate[data-welcome]{min-height:0;padding:24px 18px}}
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
  // The sign-in card (.aes) shares the .aem frame: it is not an email sheet, and it steps aside for this one.
  if (document.querySelector('.aem:not(.aes)')) return;
  document.querySelector('.aes')?.remove();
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
    const fine = el('p', 'aem__fine', 'Only you can approve what your wallet signs.');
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
    let signedIn: Awaited<ReturnType<PrivyClient['auth']['email']['loginWithCode']>> | null = null;
    // Another code, once the first has had time to arrive.
    const resend = el('button', 'aem__link aem__link--center');
    resend.type = 'button';
    const hold = (): void => {
      let left = 30;
      resend.disabled = true;
      const tick = (): void => {
        resend.textContent = left > 0 ? `Send a new code in ${left}s` : 'Send a new code';
        resend.disabled = left > 0;
        if (left-- > 0 && (resend.isConnected || left === 29)) setTimeout(tick, 1000);
      };
      tick();
    };
    resend.addEventListener('click', () => {
      resend.disabled = true;
      resend.textContent = 'Sending…';
      err.textContent = '';
      void (async () => {
        try {
          const { privy } = await loadPrivy();
          await privy.auth.email.sendCode(email);
          input.value = '';
          input.focus();
          hold();
        } catch (x) {
          err.textContent = emailError(x);
          resend.disabled = false;
          resend.textContent = 'Send a new code';
        }
      })();
    });
    hold();
    form.append(input, err, go);
    box.append(p, form, resend, again);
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
          // A code works once. When only the set-up after it failed, Continue carries on from there.
          const session = (signedIn ??= await privy.auth.email.loginWithCode(email, code));
          // Only the part before the @ is kept, on this device, to suggest an Aretia username (src/profile/onboard.ts).
          try {
            localStorage.setItem('aretia-username-hint', email.split('@')[0] ?? '');
          } catch {
            // no suggestion
          }
          // Private user record (api/_records.ts): the server keeps the email only if Privy confirms these are its wallets.
          for (const acc of ((session as { user?: { linked_accounts?: { type?: string; address?: string; chain_type?: string }[] } }).user?.linked_accounts ?? [])) {
            if (acc.type === 'wallet' && acc.address && (acc.chain_type === 'ethereum' || acc.chain_type === 'solana')) void import('../lib/records').then((r) => r.recordWallet(acc.address, acc.chain_type === 'solana' ? 'solana' : 'evm', email));
          }
          go.textContent = 'Setting up your wallet…';
          await afterSignIn(mod, privy, session.user, session.is_new_user === true);
          close();
        } catch (x) {
          go.disabled = false;
          go.textContent = 'Continue';
          err.textContent = signedIn ? 'You are signed in, but your wallet is not ready yet. Press Continue to try again.' : emailError(x);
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
  // connectEvm: perps asks for the email wallet's Ethereum account (its perps account). True when it was asked; false when this device
  // is not signed in by email or the wallet is not ready yet.
  const connectEvm = (): boolean => {
    if (!store.get() || !announced) return false;
    window.dispatchEvent(new CustomEvent(CONNECT_EVM_EVENT, { detail: { uuid: announced.uuid, rdns: EMAIL_WALLET_RDNS } }));
    return true;
  };
  (window as unknown as { AretiaEmailLogin?: unknown }).AretiaEmailLogin = { open: openSheet, signOut: () => void signOut(), signedIn: () => store.get(), exportKeys: openExport, connectEvm };
  drawWelcome();
  signInButton();
  listenForAppAnswer();
  if (new URLSearchParams(location.search).get('privy_oauth_code')) return takeGoogleAnswer();
  if (!store.get()) return;
  // A returning visitor: bring the wallets back without asking again. Each step is logged, so a restore that fails can be read in the console.
  const t0 = performance.now();
  const log = (step: string, detail?: unknown): void => console.info(`[email wallet] ${step} +${Math.round(performance.now() - t0)}ms`, detail ?? '');
  void restoreWithRetries({
    attempt: async () => {
      log('restoring');
      const { mod, privy } = await loadPrivy();
      log('privy ready');
      const { user } = await privy.user.get();
      log(user ? 'session found' : 'no session');
      if (!user) return false;
      // Signed out while this was under way: nothing is brought back.
      if (byHand) return true;
      void signedInHere(() => privy.getAccessToken(), false);
      await exposeWallets(mod, privy, await ensureWallets(mod, privy, user));
      log('wallets ready');
      connectBoth();
      log('connected');
      return true;
    },
    wait: waitOrBack,
    stopped: () => byHand,
    onFail: (e, tries) => console.warn(`[email wallet] restore try ${tries} failed`, e),
  }).then((end) => {
    log(`restore ${end}`);
    if (end === 'ended') sessionOver();
    if (end === 'gave-up') toast('Could not reach the sign-in service. Refresh the page to try again.', 'error');
  });
}

/** The service says this device is no longer signed in: what marked it as signed in is cleared, and the person is told why. */
function sessionOver(): void {
  store.set(false);
  try {
    if (localStorage.getItem('aretia:lastWalletName') === EMAIL_WALLET_NAME) localStorage.removeItem('aretia:lastWalletName');
    if (readSaved(localStorage)?.name === EMAIL_WALLET_NAME) window.dispatchEvent(new Event(DISCONNECT_EVM_EVENT));
  } catch {
    // storage blocked: nothing was kept
  }
  toast('Your sign-in has ended. Please sign in again.', 'error');
}

/**
 * The top bar's button reads "Sign in / Sign up" for someone not signed in (owner 2026-12-11), and opens the same choice as the
 * welcome: Google, email, or an existing wallet. Signed in, it is the wallet button again. The wallet picker itself is unchanged.
 */
function signInButton(): void {
  let passThrough = false;
  const label = (): void => {
    const btn = document.querySelector<HTMLElement>('header.nav .aw-connect-btn');
    const span = btn?.querySelector<HTMLElement>('.aw-label');
    if (!btn || !span) return;
    const out = btn.getAttribute('data-connected') !== 'true';
    if (out && span.textContent !== 'Sign in') span.textContent = 'Sign in';
    btn.classList.toggle('aw-connect-btn--signin', out);
    if (!btn.dataset.signinWired) {
      btn.dataset.signinWired = '1';
      btn.addEventListener('click', (e) => {
        if (passThrough || btn.getAttribute('data-connected') === 'true') return;
        e.stopImmediatePropagation();
        e.preventDefault();
        openSignIn(() => {
          passThrough = true;
          btn.click();
          passThrough = false;
        });
      }, true);
      // A click made before this was wired (index.astro holds it): open the sign-in now.
      const w = window as unknown as { __aewTap?: string };
      if (w.__aewTap === 'signin') {
        w.__aewTap = undefined;
        btn.style.opacity = '';
        if (btn.getAttribute('data-connected') !== 'true') openSignIn(() => { passThrough = true; btn.click(); passThrough = false; });
      }
    }
  };
  label();
  new MutationObserver(label).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-connected'] });
}

function openSignIn(connectWallet: () => void): void {
  if (document.querySelector('.aes')) return;
  injectCss();
  void loadPrivy().catch(() => undefined);
  const wrap = el('div', 'aem aes');
  const box = el('div', 'aem__box aes__box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Sign in or sign up to Aretia');
  const close = (): void => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  const x = el('button', 'aem__x aes__x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Close');
  x.addEventListener('click', close);
  box.append(x);
  fillWelcome(box, () => { close(); connectWallet(); });
  // Email opens its own sheet: this one steps aside.
  box.querySelector('.aew__btn--mail')?.addEventListener('click', close);
  wrap.append(box);
  document.body.append(wrap);
}
