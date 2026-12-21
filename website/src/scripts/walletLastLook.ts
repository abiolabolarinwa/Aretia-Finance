/**
 * What the wallet looked like the last time it was on screen on this device: whose it was and its total. A page opened or refreshed shows
 * it in the first frame, before the wallet has even reconnected, and the fresh figures replace it (owner 2026-12-21: the balance must be
 * there at once). Two readers share it: a small script in wallet/index.astro that writes the total while the page is still being read, and
 * walletApp.ts, which draws the kept list of tokens (walletBalanceCache.ts) until the wallet is back.
 *
 * It is only used while this device still remembers a sign-in, never for a wallet with a lock on it, and is thrown away on signing out.
 */
import { lockKey } from '../swings/account/walletLock';
import { KEEP_MS } from './walletBalanceCache';

export const LOOK_KEY = 'aretia-last-look-v1';
/** Any one of these on the device means someone may be coming back already signed in (the same three as the page's first scripts). */
export const SIGNED_IN_KEYS = ['aretia-email-session', 'aretia:lastWalletName', 'aretia-evm-wallet'] as const;

export interface LastLook {
  at: number;
  /** The Solana address, and the Ethereum-style one beside it. At least one is set. */
  sol: string | null;
  evm: string | null;
  /** The total as it was written on the page: always dollars, "$1,234.56". */
  total: string;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The last look, when there is one worth showing. */
export function readLook(store: Store | null, now = Date.now()): LastLook | null {
  if (!store) return null;
  try {
    const email = store.getItem('aretia-email-session') === '1';
    if (!email && !SIGNED_IN_KEYS.slice(1).some((k) => !!store.getItem(k))) return null;
    const v = JSON.parse(store.getItem(LOOK_KEY) ?? 'null') as Partial<Record<keyof LastLook, unknown>> | null;
    if (!v || typeof v.at !== 'number' || now - v.at > KEEP_MS || v.at > now + 60_000) return null;
    const sol = text(v.sol);
    const evm = text(v.evm);
    if (!sol && !evm) return null;
    if (sol && store.getItem(lockKey(sol))) return null;
    if (typeof v.total !== 'string' || !/^\$[\d,.]+(e-\d+)?$/.test(v.total)) return null;
    return { at: v.at, sol, evm, total: v.total };
  } catch {
    return null;
  }
}

export function saveLook(store: Store | null, look: Omit<LastLook, 'at'>, now = Date.now()): void {
  if (!store || (!look.sol && !look.evm)) return;
  try {
    store.setItem(LOOK_KEY, JSON.stringify({ at: now, ...look }));
  } catch {
    // full or blocked: the next open waits for the wallet, as before
  }
}

export function forgetLook(store: Store | null): void {
  try {
    store?.removeItem(LOOK_KEY);
  } catch {
    // blocked: nothing was kept either
  }
}
