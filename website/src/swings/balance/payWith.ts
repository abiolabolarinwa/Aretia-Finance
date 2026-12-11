/**
 * "Pay with: Your balance": one total in dollars, and Aretia works out what to pay with. The dashboard publishes what the person
 * holds on every network (window.AretiaHoldings); the swap card asks here which holding on its network to spend, and, when there is
 * none, where the money is instead.
 */
export interface HeldRow {
  chain: string;
  /** Token address; null for the network's own coin. */
  address: string | null;
  symbol: string;
  decimals: number | null;
  /** Dollar value. */
  value: number;
}

const STABLE = /^(USDC|USDT|USDC\.E|USDT0|DAI|PYUSD|FDUSD|USD1)$/i;
/** Below this a holding is dust: not worth choosing to pay with. */
export const DUST_USD = 0.5;

export const totalOf = (rows: readonly HeldRow[]): number => rows.reduce((t, r) => t + (Number.isFinite(r.value) && r.value > 0 ? r.value : 0), 0);

/**
 * The holding to pay with on one network: dollar stablecoins first, then the network's own coin, then whatever is worth most; never
 * the token being bought, never dust. Null when nothing on that network is worth spending.
 */
export function bestPayWith(rows: readonly HeldRow[], chain: string, buying: string | null): HeldRow | null {
  const same = (a: string | null, b: string | null): boolean => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  const usable = rows.filter((r) => r.chain === chain && r.value >= DUST_USD && r.decimals !== null && !(buying && r.address && same(r.address, buying)));
  const rank = (r: HeldRow): number => (STABLE.test(r.symbol) ? 2 : r.address === null ? 1 : 0);
  return usable.sort((a, b) => rank(b) - rank(a) || b.value - a.value)[0] ?? null;
}

/** Where the money is: the network holding the most, with its dollar value. Null when nothing is held. */
export function richestChain(rows: readonly HeldRow[]): { chain: string; value: number } | null {
  const by = new Map<string, number>();
  for (const r of rows) if (r.value > 0) by.set(r.chain, (by.get(r.chain) ?? 0) + r.value);
  let best: { chain: string; value: number } | null = null;
  for (const [chain, value] of by) if (!best || value > best.value) best = { chain, value };
  return best;
}
