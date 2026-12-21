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

/**
 * The official dollar coins the one balance spends, by network: Circle's USDC, and Paxos's USDG on Robinhood Chain. Money arrives
 * in these by deposit, often before the address has ever sent anything there, so they are never treated as an unasked-for airdrop. Each
 * is one exact contract, so a look-alike token does not match.
 */
export const OFFICIAL_DOLLARS: Readonly<Record<string, string>> = {
  ethereum: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  bnb: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
  polygon: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359',
  base: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  arbitrum: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
  robinhood: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
};
export const isOfficialDollar = (chain: string, address: string): boolean => OFFICIAL_DOLLARS[chain] === address.toLowerCase();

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
