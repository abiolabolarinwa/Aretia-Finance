/**
 * The last balance list seen for a wallet, kept on this device, so the wallet opens with its total on screen at once while the fresh numbers
 * are read. Kept per address and kind (Solana, an Ethereum-style account, or its perps account); a list older than 30 days is not shown. Only public data (an
 * address's balances and prices) is kept, never a key.
 */
const PREFIX = 'aretia-bal:';
/** A kept list older than this is not shown. It is on screen only until the fresh one is read, a few seconds, so even an old one is better than none. */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** The biggest holdings only, so a wallet full of dust cannot fill the device's storage. */
export const KEEP_ROWS = 80;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export type KeptKind = 'sol' | 'evm' | 'perps';

const keyOf = (kind: KeptKind, address: string): string => `${PREFIX}${kind}:${kind === 'sol' ? address : address.toLowerCase()}`;

/** Keeps a wallet's list, the most valuable rows first. Storage that is full or blocked is ignored. */
export function keepBalances<T extends { value: number | null }>(store: Store | null, kind: KeptKind, address: string, rows: readonly T[], now = Date.now()): void {
  if (!store || !address) return;
  const top = [...rows].sort((a, b) => (b.value ?? -1) - (a.value ?? -1)).slice(0, KEEP_ROWS);
  try {
    store.setItem(keyOf(kind, address), JSON.stringify({ at: now, rows: top }));
  } catch {
    // full or blocked: the next open reads afresh
  }
}

/** The kept list for a wallet, if there is one from the last 30 days. */
export function keptBalances<T>(store: Store | null, kind: KeptKind, address: string, now = Date.now()): { at: number; rows: T[] } | null {
  if (!store || !address) return null;
  try {
    const v = JSON.parse(store.getItem(keyOf(kind, address)) ?? 'null') as { at?: unknown; rows?: unknown } | null;
    if (!v || typeof v.at !== 'number' || !Array.isArray(v.rows) || now - v.at > KEEP_MS || v.at > now + 60_000) return null;
    return { at: v.at, rows: v.rows as T[] };
  } catch {
    return null;
  }
}
