/**
 * Swap history for the Activity tab. Kept only in this browser (localStorage), never sent anywhere, and
 * tied to the wallet address it belongs to so another wallet in the same browser does not see it.
 * Storage can be unavailable (private windows, blocked site data), so every access is guarded and the
 * app works without it.
 */
import type { ChainId, TransactionStatus } from './core/types.js';

export interface HistoryItem {
  id: string;
  at: number;
  account: string;
  chain: ChainId;
  provider: string;
  fromSymbol: string;
  toSymbol: string;
  /** Human-readable amounts, as shown to the user. */
  amountIn: string;
  expectedOut: string;
  txId: string | null;
  status: TransactionStatus;
  /** The two tokens' addresses, so the activity list can open their chart and details. Absent on swaps saved before this was kept. */
  fromAddress?: string;
  toAddress?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'aretia-swings-history-v1';
/** Sent when a confirmed trade is saved; detail.account is the wallet it belongs to. */
export const HISTORY_SAVED_EVENT = 'aretia:history-saved';
const MAX = 100;
const STATUSES: TransactionStatus[] = ['quoting', 'building', 'simulating', 'awaiting-signature', 'submitted', 'confirmed', 'failed', 'rejected', 'expired'];

const valid = (v: unknown): v is HistoryItem => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.at === 'number' &&
    typeof o.account === 'string' &&
    typeof o.chain === 'string' &&
    typeof o.provider === 'string' &&
    typeof o.fromSymbol === 'string' &&
    typeof o.toSymbol === 'string' &&
    typeof o.amountIn === 'string' &&
    typeof o.expectedOut === 'string' &&
    (o.txId === null || typeof o.txId === 'string') &&
    STATUSES.includes(o.status as TransactionStatus) &&
    (o.fromAddress === undefined || typeof o.fromAddress === 'string') &&
    (o.toAddress === undefined || typeof o.toAddress === 'string')
  );
};

/** An amount the Swap box can be filled with as it stands: digits and at most one decimal point. */
const PLAIN_AMOUNT = /^(?:\d+|\d*\.\d+)$/;

/**
 * The swap to offer to repeat: the newest swap among `items` that confirmed, kept both tokens' addresses and has an amount the box can take.
 * One tap then fills the pair and the amount; the person still reviews the new quote and confirms it. Null when there is none.
 */
export function lastSwapOf(items: readonly HistoryItem[]): HistoryItem | null {
  let best: HistoryItem | null = null;
  for (const i of items) {
    if (i.status !== 'confirmed' || !i.fromAddress || !i.toAddress || !PLAIN_AMOUNT.test(i.amountIn) || !(Number(i.amountIn) > 0)) continue;
    if (best === null || i.at > best.at) best = i;
  }
  return best;
}

/** "25 USDC → BONK", for the Repeat button. */
export const repeatLabel = (i: Pick<HistoryItem, 'amountIn' | 'fromSymbol' | 'toSymbol'>): string => `${i.amountIn} ${i.fromSymbol} \u2192 ${i.toSymbol}`;

export class SwapHistory {
  constructor(private readonly storage: StorageLike | null) {}

  private read(): HistoryItem[] {
    try {
      const raw = this.storage?.getItem(KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(valid) : [];
    } catch {
      return [];
    }
  }

  private write(items: HistoryItem[]): void {
    // Private user record of each swap with a transaction (src/lib/records.ts), best-effort.
    for (const i of items.slice(0, 5)) {
      if (i.txId && i.account) void import('../lib/records.js').then((r) => r.recordActivity({ address: i.account, network: i.account.startsWith('0x') ? 'evm' : 'solana', chain: String(i.chain), kind: 'swap', tx: i.txId!, tokenIn: i.fromAddress ?? i.fromSymbol, tokenOut: i.toAddress ?? i.toSymbol, amountIn: i.amountIn, amountOut: i.expectedOut })).catch(() => undefined);
    }
    try {
      this.storage?.setItem(KEY, JSON.stringify(items.slice(0, MAX)));
    } catch {
      // Not saved: history is a convenience only.
    }
  }

  list(account: string | null): HistoryItem[] {
    if (!account) return [];
    return this.read()
      .filter((i) => i.account.toLowerCase() === account.toLowerCase())
      .sort((a, b) => b.at - a.at);
  }

  /** Adds or replaces by id. */
  save(item: HistoryItem): void {
    this.write([item, ...this.read().filter((i) => i.id !== item.id)]);
    // A finished trade is copied to the wallet's account at once when it is signed in (walletSwings.ts), not only at the next sign-in.
    if (item.status === 'confirmed' && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(HISTORY_SAVED_EVENT, { detail: { account: item.account } }));
  }

  /** Adds the items this device does not have yet (by id); the ones it has are kept as they are. Returns how many were new. */
  merge(items: HistoryItem[]): number {
    const have = new Set(this.read().map((i) => i.id));
    const fresh = items.filter((i) => valid(i) && !have.has(i.id));
    if (fresh.length > 0) this.write([...this.read(), ...fresh].sort((a, b) => b.at - a.at));
    return fresh.length;
  }

  setStatus(id: string, status: TransactionStatus): void {
    this.write(this.read().map((i) => (i.id === id ? { ...i, status } : i)));
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
