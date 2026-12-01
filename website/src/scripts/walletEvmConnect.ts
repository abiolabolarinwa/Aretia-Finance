/**
 * MetaMask and the other Ethereum-style wallets, connected from the main Connect picker (public/assets/wallet/wallet.js), not only from a
 * swap. The picker asks through window events; the wallet page connects with its own EvmSession and tells the picker how it went through
 * `window.AretiaWallet.setEvm`. In a computer browser an installed wallet (MetaMask, Rabby, Coinbase Wallet...) is found by EIP-6963; on a
 * phone and in the Aretia app, where no wallet is built into the page, "MetaMask" opens the MetaMask app through WalletConnect, and "Other
 * Ethereum wallet" shows WalletConnect's own list. Aretia never holds a key: the wallet only shares its address until it is asked to sign.
 */
import type { EvmSession } from '../swings/chains/evmSession.js';
import { SwingsError } from '../swings/core/types.js';
import { connectWalletConnect, hasSavedSession, isProjectId, markSession, pairingLoader, restoreWalletConnect } from '../swings/wallet/walletConnect.js';

export const CONNECT_EVM_EVENT = 'aretia:connect-evm';
export const DISCONNECT_EVM_EVENT = 'aretia:disconnect-evm';
const SAVED_KEY = 'aretia-evm-wallet';
/** How long the MetaMask app link may take to be ready (WalletConnect reaching its relay) before the person is told. */
export const PAIRING_TIMEOUT_MS = 20_000;

/** The link that opens the MetaMask app on a phone with a WalletConnect pairing (MetaMask's own universal link). Pure. */
export const metamaskWcLink = (uri: string, nativeApp = false): string =>
  // Inside the Aretia app the web link (metamask.app.link) is a redirect page that Android hands to Chrome, so MetaMask never gets the
  // pairing; MetaMask's own scheme goes straight to the MetaMask app.
  nativeApp ? `metamask://wc?uri=${encodeURIComponent(uri)}` : `https://metamask.app.link/wc?uri=${encodeURIComponent(uri)}`;

/** Whether this page runs inside the Aretia app (Capacitor), not a phone browser. */
export function isNativeShell(): boolean {
  const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform();
  } catch {
    return false;
  }
}

/** What the picker asks for: an installed wallet (by its EIP-6963 uuid or rdns), the MetaMask app, or WalletConnect's list. */
export interface EvmConnectRequest {
  uuid?: string;
  rdns?: string;
  via?: 'metamask' | 'walletconnect';
}

export interface EvmPanelState {
  name: string | null;
  address: string | null;
  busy: boolean;
  error: string | null;
}

interface Saved {
  name: string;
  via: 'injected' | 'walletconnect';
}

/** The saved choice, if it is one this page can resume. Pure apart from reading storage. */
export function readSaved(storage: Pick<Storage, 'getItem'> | null): Saved | null {
  try {
    const v = JSON.parse(storage?.getItem(SAVED_KEY) ?? 'null') as Saved | null;
    return v && typeof v.name === 'string' && v.name.length > 0 && v.name.length < 60 && (v.via === 'injected' || v.via === 'walletconnect') ? v : null;
  } catch {
    return null;
  }
}

/** Plain words for a failed connection. Pure. */
export function connectError(e: unknown): string {
  if (e instanceof SwingsError) return e.message;
  const m = e instanceof Error ? e.message : String(e ?? '');
  if (/reject|denied|cancel/i.test(m)) return 'The connection was cancelled in the wallet.';
  return 'The wallet could not be connected. Open it, unlock it and try again.';
}

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const panel = (s: EvmPanelState): void => {
  (window as unknown as { AretiaWallet?: { setEvm?: (s: EvmPanelState) => void } }).AretiaWallet?.setEvm?.(s);
};

/**
 * Listens for the picker's requests and resumes a wallet connected before. `onAccount` gets the account (or null after a disconnect) and the
 * wallet's name, and does the rest (holdings, Perps signing, the swap).
 */
export function initEvmConnect(o: { session: EvmSession; projectId: string; onAccount(account: string | null, name: string | null): void; open?: (url: string) => void }): { resume(): Promise<void> } {
  const open = o.open ?? ((url: string) => (window.location.href = url));
  let name: string | null = null;
  const done = (account: string, n: string, via: Saved['via']): void => {
    name = n;
    try {
      storage()?.setItem(SAVED_KEY, JSON.stringify({ name: n, via } satisfies Saved));
    } catch {
      // not kept: the next visit asks again
    }
    panel({ name: n, address: account, busy: false, error: null });
    o.onAccount(account, n);
  };

  window.addEventListener(CONNECT_EVM_EVENT, (e) => {
    const req = ((e as CustomEvent<EvmConnectRequest>).detail ?? {}) as EvmConnectRequest;
    panel({ name, address: null, busy: true, error: null });
    void (async () => {
      try {
        if (req.via) {
          if (!isProjectId(o.projectId)) throw new SwingsError('config-missing', 'Phone wallets cannot be connected here yet (WalletConnect is not set up).');
          // WalletConnect that cannot reach its relay never shows a pairing: after a while the person is told, instead of a wait without end.
          let paired = false;
          const stall = setTimeout(() => {
            if (!paired) panel({ name, address: null, busy: false, error: 'WalletConnect could not be reached. Check your connection and try again.' });
          }, PAIRING_TIMEOUT_MS);
          const account = await connectWalletConnect(
            o.session,
            o.projectId,
            req.via === 'metamask'
              ? pairingLoader((uri) => {
                  paired = true;
                  clearTimeout(stall);
                  open(metamaskWcLink(uri, isNativeShell()));
                })
              : undefined,
          ).finally(() => clearTimeout(stall));
          done(account, req.via === 'metamask' ? 'MetaMask' : (o.session.walletName ?? 'WalletConnect'), 'walletconnect');
          return;
        }
        const found = await o.session.discover();
        const w = found.find((x) => req.uuid && x.info.uuid === req.uuid) ?? found.find((x) => req.rdns && x.info.rdns === req.rdns);
        if (!w) throw new SwingsError('provider-failed', 'That wallet was not found in this browser. Make sure it is installed and enabled, then reload.');
        const account = await o.session.connect(w.info.uuid);
        done(account, w.info.name, 'injected');
      } catch (err) {
        const said = connectError(err);
        // On a phone the wallet is another app, not a browser button: the advice says so.
        panel({ name, address: o.session.account, busy: false, error: req.via && /didn't answer/.test(said) ? 'MetaMask did not confirm in time. Open MetaMask, approve the connection, then come back and try again.' : said });
      }
    })();
  });

  window.addEventListener(DISCONNECT_EVM_EVENT, () => {
    void o.session.disconnect().catch(() => undefined);
    markSession(false);
    try {
      storage()?.removeItem(SAVED_KEY);
    } catch {
      // nothing kept
    }
    name = null;
    panel({ name: null, address: null, busy: false, error: null });
    o.onAccount(null, null);
  });

  return {
    /** Reconnects, without any prompt, the wallet chosen on an earlier visit (the wallet still decides: it may ask, or have forgotten). */
    async resume(): Promise<void> {
      const saved = readSaved(storage());
      if (!saved) return;
      let account: string | null;
      try {
        if (saved.via === 'walletconnect') account = isProjectId(o.projectId) && hasSavedSession() ? await restoreWalletConnect(o.session, o.projectId) : null;
        else account = await o.session.resume(saved.name);
      } catch {
        account = null;
      }
      if (!account) return;
      name = saved.name;
      panel({ name: saved.name, address: account, busy: false, error: null });
      o.onAccount(account, saved.name);
    },
  };
}
