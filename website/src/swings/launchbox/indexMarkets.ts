/**
 * Launch Box numbers from Aretia's own Market Indexer (mi_pools, mi_tokens): no DexScreener, no GeckoTerminal.
 * Each token's deepest active pool gives its price, 24h change, volume and liquidity; the value is the index's
 * fully diluted value (price × supply). A token the index has no pool for is simply absent from the map.
 */
import type { MiChain } from '../mi/chains.js';
import type { MarketInfo } from './markets.js';
import { MAX_PLAUSIBLE_LIQUIDITY_USD, POOL_SELECT, rowFromRecord, tokenPath, type PoolRecord, type Reader } from '../mi/marketList.js';

const EXPLORER: Readonly<Record<MiChain, string>> = {
  solana: 'https://solscan.io/account/',
  bnb: 'https://bscscan.com/address/',
  ethereum: 'https://etherscan.io/address/',
  polygon: 'https://polygonscan.com/address/',
  base: 'https://basescan.org/address/',
  robinhood: 'https://explorer.robinhood.com/address/',
};

const clean = (a: string): string => a.replace(/[^A-Za-z0-9]/g, '');
/** The index keeps EVM addresses in lower case; Solana mints as they are. */
export const indexKey = (chain: MiChain, address: string): string => (chain === 'solana' ? address : address.toLowerCase());

export function poolsOfTokensPath(chain: MiChain, addresses: readonly string[]): string {
  const list = addresses.map((a) => clean(indexKey(chain, a))).join(',');
  return `mi_pools?select=${POOL_SELECT}&chain=eq.${chain}&base=in.(${list})&state=eq.active&paused=is.false&liquidity_usd=gt.0&liquidity_usd=lte.${MAX_PLAUSIBLE_LIQUIDITY_USD}&order=liquidity_usd.desc.nullslast,key.desc&limit=${Math.min(1000, addresses.length * 6)}`;
}

/** Throws when the index cannot be read, so the caller can say unavailable rather than empty. */
export async function fetchIndexPools(reader: Reader, chain: MiChain, addresses: readonly string[], now: number): Promise<Map<string, MarketInfo>> {
  const out = new Map<string, MarketInfo>();
  if (addresses.length === 0) return out;
  const pools = (await reader.get(poolsOfTokensPath(chain, addresses), false)).rows as PoolRecord[];
  const deepest = new Map<string, PoolRecord>();
  for (const p of pools) if (p.base && !deepest.has(p.base)) deepest.set(p.base, p);
  if (deepest.size === 0) return out;
  const keys = [...deepest.keys()].map((b) => `${chain}:${b}`);
  const tokens = new Map<string, { symbol: string; name: string; decimals: number; total_supply?: string | null }>();
  for (const t of (await reader.get(tokenPath(keys, true), false)).rows as { key: string; symbol: string; name: string; decimals: number; total_supply?: string | null }[]) tokens.set(t.key, t);
  for (const [base, p] of deepest) {
    const row = rowFromRecord(p, tokens as never, now);
    if (!row) continue;
    out.set(base, {
      priceUsd: row.priceUsd,
      change24h: row.change?.h24 ?? null,
      volume24hUsd: row.volume24hUsd,
      liquidityUsd: row.liquidityUsd,
      capUsd: row.capUsd,
      capKind: row.capUsd !== null ? 'fdv' : null,
      pool: { dex: row.venue ?? p.dex ?? 'pool', address: p.address, url: `${EXPLORER[chain]}${p.address}`, quoteSymbol: row.quoteSymbol || null, quoteAddress: p.quote ?? undefined, quoteMajor: true },
    });
  }
  return out;
}
