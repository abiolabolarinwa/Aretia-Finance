/**
 * What one whole quote token (WETH, WBNB, WSOL, WMATIC...) was worth in dollars at the time of each candle, read from the Market
 * Indexer's OWN stored trades of that token's most liquid pool against a dollar stablecoin. Nothing here is invented: a candle
 * with no reference trade shortly before it gets no dollar candle, and the answer says which pool the figures came from and when
 * the newest reference trade happened, so the chart can show it.
 */
import type { MiPool, MiTrade } from './types.js';
import type { MiStore } from './store.js';
import { chainConfig, NATIVE_ADDRESS, type MiChain } from './chains.js';
import { toNumber } from './math.js';
import { WRAPPED_NATIVE } from '../dex/entries.js';

/** A reference trade older than this (before the end of a candle) is too old to price it. */
export const MAX_REFERENCE_AGE_S = 2 * 3600;

export interface QuoteReference {
  /** The pool the dollar prices came from. */
  pool: string;
  /** Pool name for display, such as "WETH / USDC". */
  label: string;
  /** Reference trades, oldest first: [unix seconds, dollars per whole quote token]. */
  points: [number, number][];
  /** Dollar price of the newest reference trade used, and when it happened. */
  latest: { price: number; at: number };
  /** True when the reference pool's price is dollars per quote token inverted (the dollar coin is its first token). */
  inverted?: boolean;
}

/** The reference pool for a quote token: the most liquid followed pool pairing it with a dollar stablecoin. Null when there is none. */
export async function findReferencePool(store: MiStore, chain: MiChain, quote: string): Promise<{ pool: MiPool; inverted: boolean; label: string } | null> {
  return (await findReferencePools(store, chain, quote))[0] ?? null;
}

/** The deepest dollar pools of each chain's native token (Uniswap, PancakeSwap, QuickSwap), tried before any other. */
export const REFERENCE_POOLS: Readonly<Partial<Record<MiChain, readonly string[]>>> = {
  ethereum: ['0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', '0x11b815efb8f581194ae79006d24e0d814b7697f6', '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc', '0x0d4a11d5eeaac28ec3f61d100daf4d40471f1852'],
  bnb: ['0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae', '0x36696169c63e42cd08ce11f5deebbcebae652050', '0x58f876857a02d6762e0101bb5c46a8c1ed44dc16'],
  polygon: ['0xa374094527e1673a86de625aa59517c5de346d32', '0x6e7a5fafcec6bb1e78bae2a1f0b612012bf14827'],
  base: ['0x6c561b446416e1a00e8e93e221854d6ea4171372', '0xd0b53d9277642d899df5c87a3966a349a798f224'],
  // SOL / USDC on Raydium AMM v4 and Orca: the worker follows them always (solana:watched), so SOL-paired charts keep their dollar price.
  solana: ['58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2', 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'],
};

async function pinnedReferences(store: MiStore, chain: MiChain, quote: string): Promise<{ pool: MiPool; inverted: boolean; label: string }[]> {
  const keys = (REFERENCE_POOLS[chain] ?? []).map((a) => `${chain}:${a}`);
  if (keys.length === 0) return [];
  const cfg = chainConfig(chain);
  const asked = quote === NATIVE_ADDRESS ? ((WRAPPED_NATIVE as Record<string, string | undefined>)[chain] ?? quote) : quote;
  const isUsd = (a: string): boolean => cfg.quoteTokens.some((x) => x.address === a && x.role === 'usd');
  const symbolOf = (a: string): string => cfg.quoteTokens.find((x) => x.address === a)?.symbol ?? 'USD';
  const got = await store.getPools(keys);
  const out: { pool: MiPool; inverted: boolean; label: string }[] = [];
  for (const k of keys) {
    const p = got.get(k);
    if (!p || p.paused) continue;
    if (p.base === asked && isUsd(p.quote)) out.push({ pool: p, inverted: false, label: `${symbolOf(p.base)} / ${symbolOf(p.quote)}` });
    else if (p.quote === asked && isUsd(p.base)) out.push({ pool: p, inverted: true, label: `${symbolOf(p.quote)} / ${symbolOf(p.base)}` });
  }
  return out;
}

/** Every pool that can serve as the reference, the most liquid first. */
export async function findReferencePools(store: MiStore, chain: MiChain, quote: string): Promise<{ pool: MiPool; inverted: boolean; label: string }[]> {
  const cfg = chainConfig(chain);
  const asked = quote === NATIVE_ADDRESS ? (chain === 'solana' ? quote : (WRAPPED_NATIVE as Record<string, string | undefined>)[chain] ?? quote) : quote;
  const found = await store.listPools({ chain, tokenKey: `${chain}:${asked}`, sort: 'liquidity', limit: 200 });
  const out: { pool: MiPool; inverted: boolean; label: string }[] = [];
  const symbolOf = (a: string): string => cfg.quoteTokens.find((x) => x.address === a)?.symbol ?? 'USD';
  for (const p of found.pools) {
    if (p.paused) continue;
    const isUsd = (a: string): boolean => cfg.quoteTokens.some((x) => x.address === a && x.role === 'usd');
    // The quote token is the pool's base and a dollar stablecoin its quote: the price is already dollars per token.
    if (p.base === asked && isUsd(p.quote)) out.push({ pool: p, inverted: false, label: `${symbolOf(p.base)} / ${symbolOf(p.quote)}` });
    // Priced the other way round (stablecoin as base, the token as quote): dollars per token is one over the price.
    else if (p.quote === asked && isUsd(p.base)) out.push({ pool: p, inverted: true, label: `${symbolOf(p.quote)} / ${symbolOf(p.base)}` });
  }
  return out;
}

/** Reference trades to price candles between `fromSec` and `toSec`, with the last trade before the window as the starting point. */
export async function loadQuoteReference(store: MiStore, chain: MiChain, quote: string, fromSec: number, toSec: number): Promise<QuoteReference | null> {
  // The deepest pool is not always one whose trades are kept: the first, deepest first, with trades in the window is used.
  // Pools with a trade in or shortly before the window first (a pool just added has trades but no liquidity figure yet), then the deepest.
  const listed = await findReferencePools(store, chain, quote);
  // The chain's main dollar pools first, whatever the index's ranking says (a pool just added may be marked inactive, with no liquidity yet).
  const pinned = await pinnedReferences(store, chain, quote);
  const all = [...pinned, ...listed.filter((r) => !pinned.some((x) => x.pool.key === r.pool.key))];
  const recent = (r: { pool: MiPool }): boolean => r.pool.lastTradeAt !== null && r.pool.lastTradeAt >= (fromSec - MAX_REFERENCE_AGE_S) * 1000;
  const ordered = [...all.filter(recent), ...all.filter((r) => !recent(r))];
  for (const ref of [...pinned, ...ordered.filter((r) => !pinned.includes(r))].slice(0, 10)) {
    const got = await referenceFrom(store, chain, ref, fromSec, toSec);
    if (got) return got;
  }
  return null;
}

/**
 * The dollar price of a quote coin (WBNB, WETH) now, from the latest stored trade of its dollar pools: one light read per pool, never a
 * window of trades (a busy WBNB / USDT pool has thousands an hour). Null when none has a trade in the last two hours.
 */
export async function latestQuotePrice(store: MiStore, chain: MiChain, quote: string, nowSec: number): Promise<number | null> {
  const listed = await findReferencePools(store, chain, quote);
  const pinned = await pinnedReferences(store, chain, quote);
  const all = [...pinned, ...listed.filter((r) => !pinned.some((x) => x.pool.key === r.pool.key))].slice(0, 5);
  for (const ref of all) {
    const t = await store.lastTradeBefore(chain, ref.pool.address, nowSec + 1).catch(() => null);
    if (!t || nowSec - t.time > MAX_REFERENCE_AGE_S) continue;
    const p = toNumber(t.price);
    const usd = ref.inverted ? 1 / p : p;
    if (Number.isFinite(usd) && usd > 0) return usd;
  }
  return null;
}

async function referenceFrom(store: MiStore, chain: MiChain, ref: { pool: MiPool; inverted: boolean; label: string }, fromSec: number, toSec: number): Promise<QuoteReference | null> {
  const start = fromSec - MAX_REFERENCE_AGE_S;
  const [seed, inside] = await Promise.all([store.lastTradeBefore(chain, ref.pool.address, start), store.tradesSince(chain, ref.pool.address, start, 10_000)]);
  const trades: MiTrade[] = [...(seed ? [seed] : []), ...inside].filter((t) => t.time < toSec);
  const points: [number, number][] = [];
  for (const t of trades) {
    const p = toNumber(t.price);
    const usd = ref.inverted ? 1 / p : p;
    if (Number.isFinite(usd) && usd > 0) points.push([t.time, usd]);
  }
  points.sort((a, b) => a[0] - b[0]);
  const last = points[points.length - 1];
  if (!last) return null;
  return { pool: ref.pool.address, label: ref.label, points, latest: { price: last[1], at: last[0] }, inverted: ref.inverted };
}

/** Most extra reads one chart request may make to fill gaps (one per candle without a reference price). */
export const MAX_GAP_READS = 120;

/**
 * A busy reference pool (WBNB / USDT, WETH / USDC) trades thousands of times an hour, so the trades read for a long window cover only its
 * first hours, and later candles had no dollar price: daily or 4-hour charts of a pool quoted in WBNB or WETH came out empty. Each candle
 * still without a price gets the reference pool's last trade before it, read on its own (newest candles first, at most MAX_GAP_READS).
 */
export async function fillReferenceGaps(store: MiStore, chain: MiChain, ref: QuoteReference, at: readonly number[]): Promise<QuoteReference> {
  const missing = [...new Set(at)].filter((t) => referencePriceAt(ref.points, t) === null).sort((a, b) => b - a).slice(0, MAX_GAP_READS);
  if (missing.length === 0) return ref;
  const found: [number, number][] = [];
  for (let i = 0; i < missing.length; i += 8) {
    const got = await Promise.all(missing.slice(i, i + 8).map((t) => store.lastTradeBefore(chain, ref.pool, t + 1).catch(() => null)));
    for (const tr of got) {
      if (!tr) continue;
      const p = toNumber(tr.price);
      const usd = ref.inverted ? 1 / p : p;
      if (Number.isFinite(usd) && usd > 0) found.push([tr.time, usd]);
    }
  }
  if (found.length === 0) return ref;
  const points = [...ref.points, ...found].sort((a, b) => a[0] - b[0]);
  return { ...ref, points };
}

/** The reference price in force at `timeSec`: the newest reference trade at or before it, if not older than the maximum age. */
export function referencePriceAt(points: readonly [number, number][], timeSec: number): number | null {
  let lo = 0;
  let hi = points.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![0] <= timeSec) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const hit = found >= 0 ? points[found]! : null;
  if (hit && timeSec - hit[0] <= MAX_REFERENCE_AGE_S) return hit[1];
  // No reference trade shortly before (the reference pool was not followed then): the first one shortly after, within the same limit.
  const next = points[found + 1];
  return next && next[0] - timeSec <= MAX_REFERENCE_AGE_S ? next[1] : null;
}

type Row = [number, number, number, number, number, number];

/** Candles priced in a quote token, turned into dollars with the reference price at the END of each candle. Candles with no reference price are dropped. */
export function convertRowsToUsd(rows: readonly Row[], stepSec: number, points: readonly [number, number][]): Row[] {
  const out: Row[] = [];
  for (const [t, o, h, l, c, v] of rows) {
    const u = referencePriceAt(points, t + stepSec - 1);
    if (u === null) continue;
    out.push([t, o * u, h * u, l * u, c * u, v * u]);
  }
  return out;
}
