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
  btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="#0070C0"/><path d="M9 13h22v14H9z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><path d="M9.5 13.5 20 21l10.5-7.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg>');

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
    const loaded = new Promise<void>((r) => (frame.onload = () => r()));
    document.body.append(frame);
    await loaded;
    if (frame.contentWindow) privy.setMessagePoster(frame.contentWindow as never);
    window.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow) return;
      try {
        privy.embeddedWallet.onMessage(typeof e.data === 'string' ? JSON.parse(e.data) : e.data);
      } catch {
        // not one of Privy's messages
      }
    });
    await privy.initialize();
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

// ---------------------------------------------------------------- the sign-in sheet

const CSS = `
.aem{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(15,23,42,.45);padding:16px}
.aem__box{width:min(400px,100%);background:var(--color-bg,#fff);color:var(--color-strong,#0f172a);border-radius:18px;padding:22px;box-shadow:0 24px 60px -20px rgba(0,0,0,.4);display:grid;gap:12px;font:inherit}
.aem__head{display:flex;justify-content:space-between;align-items:center}
.aem__head h2{margin:0;font-size:18px}
.aem__x{border:0;background:none;font-size:22px;line-height:1;cursor:pointer;color:inherit;padding:4px 8px}
.aem p{margin:0;font-size:14px;color:var(--color-muted,#475569)}
.aem input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--color-border,#cbd5e1);border-radius:12px;background:transparent;color:inherit}
.aem input[data-code]{letter-spacing:.4em;text-align:center;font-size:22px}
.aem__go{font:inherit;font-weight:600;font-size:15px;padding:12px;border:0;border-radius:12px;background:var(--color-brand,#0070C0);color:#fff;cursor:pointer}
.aem__go[disabled]{opacity:.6;cursor:default}
.aem__link{font:inherit;font-size:13px;border:0;background:none;color:var(--color-brand,#0070C0);cursor:pointer;padding:0;justify-self:start}
.aem__err{font-size:13px;color:#b91c1c}
.aem__fine{font-size:12px!important}
@media (max-width:720px){.aem{place-items:end center;padding:0}.aem__box{width:100%;border-radius:18px 18px 0 0;padding-bottom:calc(22px + env(safe-area-inset-bottom))}}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function openSheet(): void {
  if (document.querySelector('.aem')) return;
  if (!document.getElementById('aem-css')) {
    const s = el('style');
    s.id = 'aem-css';
    s.textContent = CSS;
    document.head.append(s);
  }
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
    const p = el('p', '', `We sent a 6-digit code to ${email}.`);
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
    const again = el('button', 'aem__link', 'Use a different email');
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
          const user = await ensureWallets(mod, privy, session.user);
          await exposeWallets(mod, privy, user);
          store.set(true);
          close();
          connectBoth();
          // A new wallet is empty: show how to add money first.
          setTimeout(() => document.querySelector<HTMLElement>('[data-dash-deposit]')?.click(), 900);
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
  (window as unknown as { AretiaEmailLogin?: unknown }).AretiaEmailLogin = { open: openSheet, signOut: () => void signOut() };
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
