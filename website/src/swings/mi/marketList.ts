/**
 * The Markets lists read straight from Aretia's own Market Indexer tables (mi_pools, mi_tokens), with real server-side paging.
 * Pure apart from the one `fetch` the reader makes; `api/_swingsMarketIndex.ts` adds the HTTP wrapper and the edge cache.
 *
 * Two ways of building a page, chosen by what the list ranks by:
 *  - SQL paging: new, by liquidity, top, and trending over 24 hours. The database orders (an existing index serves 24h volume and
 *    newest-first), cuts the page and counts the whole list, so any page of the whole list is reachable and the count is exact.
 *  - Candidate ranking: gainers, trending over 5 minutes / 1 hour / 6 hours, and a sort by price change. Those numbers live in the
 *    stats document, not in an indexed column, so the busiest CANDIDATE_CAP pools (by 24h volume) are read once, ranked here, and
 *    paged; the count says how many of those qualify.
 *
 * Rules that apply to every list (documented in docs/markets-from-index.md):
 *  - only active, unpaused pools whose liquidity is known in dollars and at least max(the chosen minimum, DUST_LIQUIDITY_USD);
 *  - trending, top and gainers need stored trades (vol24 > 0); a pool with liquidity only appears in New and By liquidity, with
 *    dashes for price change, volume and trades;
 *  - dropped as dead or unsafe-looking: price gone to nothing in every window (isDeadMarket), 20+ buys and no sell in 24 hours
 *    (nobody could sell: honeypot pattern), names the safe-text rules hide;
 *  - one row per token: the same token in several pools keeps its best-ranked pool.
 */
import { isBeyondCredible } from '../market/credible.js';
import type { MarketRow } from '../market/types.js';
import { isDeadMarket } from '../market/dead.js';
import { liveFieldsOf } from '../market/liveFields.js';
import { BULLISH_TEXT, isBullish } from '../market/bullish.js';
import { chainConfig, isMiChain, type MiChain } from './chains.js';
import { adapterById } from './dexes.js';
import { tokenDto } from './dto.js';
import { unitsToNumber } from './math.js';
import type { MiToken } from './types.js';
import { isBuyable, TRADABLE_MIN_LIQUIDITY_USD, type TradableCheck } from './solana/tradable.js';
import type { RankingSource } from './solana/ranking.js';
import { BUYABLE_MIN_LIQUIDITY_USD, ownBuyable } from './solana/buyable.js';
import type { MintFlagReader } from './solana/mintFlags.js';
import { trendingScore } from './solana/trending.js';

export type ListKind = 'trending' | 'top' | 'gainers' | 'new' | 'liquidity';
export type ListWindow = 'm5' | 'h1' | 'h6' | 'h24';
export type ListSort = 'rank' | 'liquidity' | 'volume' | 'new' | 'change';
export const LIST_KINDS: readonly ListKind[] = ['trending', 'top', 'gainers', 'new', 'liquidity'];
export const LIST_WINDOWS: readonly ListWindow[] = ['m5', 'h1', 'h6', 'h24'];
export const LIST_SORTS: readonly ListSort[] = ['rank', 'liquidity', 'volume', 'new', 'change'];
export const PAGE_SIZES: readonly number[] = [50, 100, 200];
/** The deepest result reachable (page times size). */
export const MAX_RESULT = 10_000;
/** Pools below this liquidity are never listed: nobody can trade them in a meaningful size. */
export const DUST_LIQUIDITY_USD = 50;

/**
 * A pool claiming more liquidity than this is left out of every list and total. No genuine pool on the networks Aretia indexes holds
 * $100 million, and the figure is only an estimate for Uniswap V4 pools (their tokens sit in one shared contract, so there is no per-pool
 * balance to read: the index estimates depth from the pool's liquidity setting, which a pool of a worthless token can inflate to billions).
 * Seen on Robinhood Chain: pools of $400 million to $2.2 billion with two traders and about twenty trades.
 */
export const MAX_PLAUSIBLE_LIQUIDITY_USD = 100_000_000;
/** Candidate ranking reads this many of the busiest pools. */
export const CANDIDATE_CAP = 600;
/** Honeypot pattern: this many buys in 24 hours and no sell at all. */
export const NO_SELL_BUYS = 20;
/** Gainers need a pool that has lived a little and traded a little (the same floors as the public API's gainers). */
export const GAINER_MIN_LIQUIDITY_USD = 1_000;
export const GAINER_MIN_TRADES = 5;
export const GAINER_MIN_AGE_MS = 10 * 60_000;

export interface ListQuery {
  kind: ListKind;
  chain: '' | MiChain;
  window: ListWindow;
  sort: ListSort;
  dir: 'asc' | 'desc';
  page: number;
  size: number;
  /** Dollars; 0 keeps every pool above the dust floor. */
  minLiquidityUsd: number;
  /** Only pools created within this many hours (0 = any age). */
  maxAgeHours: number;
  /** The "Bullish only" filter (market/bullish.ts): only rows that are up over both 1 hour and 24 hours, with enough trades, wallets and liquidity. */
  bullish?: boolean;
}

/** What a pool record holds after the narrow select (no whole stats document). */
export interface PoolRecord {
  key: string;
  chain: string;
  address: string;
  adapter_id: string;
  dex: string;
  base: string;
  quote: string;
  base_decimals: number | null;
  created_at: number | null;
  /** When the pool last traded (ms). The stored 24-hour figures are only as fresh as the last time they were computed, so this decides which windows are really empty. */
  last_trade_at?: number | null;
  liquidity_usd: number | null;
  vol24_usd: number | null;
  p_usd: number | null;
  rp?: number | null;
  chg: { m5: number | null; h1: number | null; h6: number | null; h24: number | null } | null;
  buys: Window4 | null;
  sells: Window4 | null;
  vol: { m5: number | null; h1: number | null; h6: number | null; h24: number | null } | null;
  ro: boolean | null;
  /** Distinct accounts that received the output of a swap in 24h (the index's best count of traders). */
  mk?: number | null;
  cp?: boolean | null;
}
interface Window4 {
  m5: number;
  h1: number;
  h6: number;
  h24: number;
}

/** How long each statistics window is, in ms. */
const WINDOW_MS: Record<ListWindow, number> = { m5: 300_000, h1: 3_600_000, h6: 21_600_000, h24: 86_400_000 };

/** Columns read from mi_pools and nothing else: the stats document is picked apart in the database, never sent whole. */
export const POOL_SELECT = 'key,chain,address,adapter_id,dex,base,quote,base_decimals,created_at,last_trade_at,liquidity_usd,vol24_usd,p_usd:stats->priceUsd,rp:stats->reservePriceUsd,chg:stats->change,buys:stats->buys,sells:stats->sells,vol:stats->volumeUsd,ro:stats->reservesOnly,mk:stats->makers24h,cp:stats->windowCapped';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** True when the list ranks by something only the stats document holds, so it is built from the candidates. */
export function usesCandidates(q: ListQuery): boolean {
  if (q.kind === 'gainers' || q.sort === 'change' || q.bullish === true) return true;
  return q.kind === 'trending' && q.window !== 'h24';
}

/** The PostgREST filters every list shares. */
function baseFilters(q: ListQuery, now: number): string[] {
  const f = ['state=eq.active', 'paused=is.false'];
  if (q.chain) f.push(`chain=eq.${q.chain}`);
  f.push(`liquidity_usd=gte.${Math.max(q.minLiquidityUsd, DUST_LIQUIDITY_USD)}`);
  f.push(`liquidity_usd=lte.${MAX_PLAUSIBLE_LIQUIDITY_USD}`);
  if (q.maxAgeHours > 0) f.push(`created_at=gte.${Math.floor(now - q.maxAgeHours * 3_600_000)}`);
  // Lists ranked by what traded in the last day hold only pools that did trade in it: a pool's stored 24-hour figures stay as they were
  // computed until it is next refreshed, so a pool that went quiet days ago would otherwise keep its old volume and sit at the top.
  if (q.kind === 'trending' || q.kind === 'top' || q.kind === 'gainers' || usesCandidates(q)) f.push('vol24_usd=gt.0', `last_trade_at=gte.${Math.floor(now - WINDOW_MS.h24)}`);
  return f;
}

/** The path (after /rest/v1/) for one SQL-paged list. The count comes back in the Content-Range header. */
export function sqlPath(q: ListQuery, now: number): string {
  const dir = q.sort === 'rank' ? undefined : q.dir;
  let order: string;
  if (q.sort === 'liquidity') order = `liquidity_usd.${dir ?? 'desc'}.nullslast,key.desc`;
  // All, in its own order: the pools that traded most recently first, so the board moves with trading. Pools with no trade yet come last, largest first.
  // (Ordering by liquidity alone left the same big pools at the top whether or not anyone was trading them.)
  else if (q.sort === 'rank' && q.kind === 'liquidity') order = `last_trade_at.desc.nullslast,liquidity_usd.desc.nullslast,key.desc`;
  else if (q.sort === 'new' || (q.sort === 'rank' && q.kind === 'new')) order = `created_at.${dir ?? 'desc'}.nullslast,key.desc`;
  else order = `vol24_usd.${dir ?? 'desc'}.nullslast,key.desc`;
  return `mi_pools?select=${POOL_SELECT}&${baseFilters(q, now).join('&')}&order=${order}&limit=${q.size}&offset=${(q.page - 1) * q.size}`;
}

/** The path that reads the candidates for a ranked list (the busiest pools by 24h volume). */
export function candidatePath(q: ListQuery, now: number): string {
  return `mi_pools?select=${POOL_SELECT}&${baseFilters({ ...q, kind: 'top' }, now).join('&')}&order=vol24_usd.desc.nullslast,key.desc&limit=${CANDIDATE_CAP}`;
}

export function tokenPath(keys: readonly string[], withSupply = false, withFlags = false, withLogo = false): string {
  const list = keys.map((k) => `"${k.replace(/[^A-Za-z0-9:._-]/g, '')}"`).join(',');
  return `mi_tokens?key=in.(${list})&select=key,symbol,name,decimals${withSupply ? ',total_supply' : ''}${withFlags ? ',mint_flags' : ''}${withLogo ? ',logo_url' : ''}&limit=${keys.length}`;
}

/** The most a fully diluted value may be to be shown: a larger one comes from a price or supply that cannot be trusted. */
export const FDV_MAX_USD = 1e12;

/** Price x total supply, in dollars; null when either is unknown or the result is not plausible. This is a fully diluted value, never a market cap. */
export function fdvOf(priceUsd: number | null, supply: string | null | undefined, decimals: number | null): number | null {
  if (priceUsd === null || !(priceUsd > 0) || decimals === null || typeof supply !== 'string' || !/^[0-9]{1,78}$/.test(supply)) return null;
  const v = priceUsd * unitsToNumber(BigInt(supply), decimals);
  return Number.isFinite(v) && v > 0 && v <= FDV_MAX_USD ? v : null;
}

type TokenInfo = Pick<MiToken, 'symbol' | 'name' | 'decimals'> & { total_supply?: string | null; mint_flags?: number | null; logo_url?: string | null };

/** A pool record as a Markets row. A number the index does not state stays null (drawn as a dash), never zero. */
export function rowFromRecord(p: PoolRecord, tokens: ReadonlyMap<string, TokenInfo>, now: number): MarketRow | null {
  if (!isMiChain(p.chain) || !p.base || !p.address) return null;
  const chain = p.chain;
  const cfg = chainConfig(chain);
  const base = tokens.get(`${chain}:${p.base}`);
  const quote = tokens.get(`${chain}:${p.quote}`);
  const baseDto = tokenDto(base ? { key: `${chain}:${p.base}`, chain, address: p.base, symbol: base.symbol, name: base.name, decimals: base.decimals, firstSeenAt: 0, firstTradeAt: null, launchboxKey: null } : undefined, p.base, p.base_decimals ?? 0);
  // A name the safe-text rules hide is hidden from every list.
  if (base && baseDto.symbol === '' && baseDto.name === '') return null;
  // The numbers that move with trades come from one function, shared with the page's live updates (market/liveFields.ts).
  const live = liveFieldsOf(p, now);
  const quoteUsdRole = cfg.quoteTokens.some((q) => q.address === p.quote && q.role === 'usd');
  const created = num(p.created_at);
  const priceUsd = live.priceUsd;
  const fdv = fdvOf(priceUsd, base?.total_supply, p.base_decimals ?? base?.decimals ?? null);
  return {
    chain,
    address: p.base,
    symbol: baseDto.symbol || p.base.slice(0, 6),
    quoteSymbol: quote?.symbol ?? cfg.quoteTokens.find((q) => q.address === p.quote)?.symbol ?? '',
    name: baseDto.name,
    icon: typeof base?.logo_url === 'string' && base.logo_url.startsWith('https://') && baseDto.symbol !== '' ? base.logo_url : null,
    decimals: p.base_decimals,
    pool: p.address,
    // A pool with no stored trade shows the price read from its reserves, marked as such; a traded price is never replaced by it.
    priceUsd,
    ...(live.priceFromReserves ? { priceFromReserves: true } : {}),
    capUsd: fdv,
    ...(fdv !== null ? { capIsFdv: true } : {}),
    ageMs: created !== null && created > 0 ? Math.max(0, now - created) : null,
    txns24h: live.txns24h,
    ...(live.txnsCapped ? { txnsCapped: true } : {}),
    volume24hUsd: live.volume24hUsd,
    traders24h: live.traders24h,
    volumeUsd: live.volumeUsd,
    txns: live.txns,
    change: live.change,
    liquidityUsd: live.liquidityUsd,
    risk: null,
    fresh: false,
    indexed: { quoteIsDollar: quoteUsdRole, evidence: adapterById(p.adapter_id)?.evidence ?? 'planned' },
    source: 'index',
    venue: adapterById(p.adapter_id)?.name ?? p.dex,
  };
}

/** True for a row that should never be listed: a price gone to nothing, or the pattern of a token nobody can sell. */
export function isUnsafeLooking(r: MarketRow, p: PoolRecord): boolean {
  if (isDeadMarket(r)) return true;
  return p.ro !== true && p.buys !== null && p.sells !== null && p.buys.h24 >= NO_SELL_BUYS && p.sells.h24 === 0;
}

const tokenKey = (r: MarketRow): string => `${r.chain}:${r.chain === 'solana' ? r.address : r.address.toLowerCase()}`;

/** One row per token, in the order given: the first (best-ranked) pool of a token stays. */
export function dedupeTokens<T extends { row: MarketRow }>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of list) {
    const k = tokenKey(x.row);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

/** The value a candidate list ranks by, or null when the pool has no such number (it then goes last, and out of gainers). */
function merit(q: ListQuery, r: MarketRow): number | null {
  if (q.sort === 'liquidity') return r.liquidityUsd;
  if (q.sort === 'new') return r.ageMs === null ? null : -r.ageMs;
  if (q.sort === 'volume') return r.volumeUsd?.[q.window] ?? null;
  if (q.sort === 'change' || q.kind === 'gainers') return r.change[q.window];
  return r.volumeUsd?.[q.window] ?? null;
}

/** Ranks the candidates for a gainers / windowed-trending / change-sorted list. Pure. */
export function rankCandidates(q: ListQuery, rows: readonly { row: MarketRow; rec: PoolRecord }[]): { row: MarketRow; rec: PoolRecord }[] {
  let kept = rows.filter((x) => !isUnsafeLooking(x.row, x.rec));
  if (q.bullish) kept = kept.filter((x) => isBullish(x.row));
  if (q.kind === 'gainers') {
    kept = kept.filter((x) => {
      const c = x.row.change[q.window];
      return c !== null && c > 0 && !isBeyondCredible(c) && (x.row.liquidityUsd ?? 0) >= GAINER_MIN_LIQUIDITY_USD && (x.row.txns24h ?? 0) >= GAINER_MIN_TRADES && (x.row.ageMs ?? 0) >= GAINER_MIN_AGE_MS;
    });
  } else if (q.kind === 'trending') {
    kept = kept.filter((x) => (x.row.volumeUsd?.[q.window] ?? 0) > 0);
  }
  const sign = q.sort !== 'rank' && q.dir === 'asc' ? 1 : -1;
  const ordered = kept
    .map((x, i) => ({ x, i, v: merit(q, x.row) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.i - b.i;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      return (a.v - b.v) * sign || a.i - b.i;
    })
    .map((o) => o.x);
  return dedupeTokens(ordered.map((x) => ({ ...x, row: x.row }))) as { row: MarketRow; rec: PoolRecord }[];
}

export interface ListAnswer {
  rows: MarketRow[];
  /** Pools in the whole list (every page). */
  total: number;
  page: number;
  size: number;
  pages: number;
  /** For a candidate-ranked list: the busiest pools it was ranked among. Absent for SQL paging. */
  rankedAmong?: number;
  /** A one-line reason this list is shorter than the others, for the page to show. */
  note: string;
}

export interface Reader {
  /** GET a PostgREST path; returns the parsed rows and the Content-Range total when asked for. */
  get(path: string, wantCount: boolean): Promise<{ rows: unknown[]; total: number | null }>;
}

/** The note a tab shows when it has fewer rows than the others, in words. */
export function listNote(q: ListQuery, total: number, rankedAmong?: number): string {
  if (q.bullish) return `${BULLISH_TEXT} Among the ${rankedAmong ?? total} busiest pools, ${total} fit.`;
  const floor = `$${Math.max(q.minLiquidityUsd, DUST_LIQUIDITY_USD).toLocaleString('en-US')}`;
  const liq = `Pools with under ${floor} of liquidity, or none known in dollars, are left out.`;
  if (q.kind === 'new') return `${liq} Newest pools first, including pools with liquidity but no trade yet (their price change, volume and trades show a dash).`;
  if (q.kind === 'liquidity') return `${liq} Largest pools first, including pools with no trade yet (shown with a dash where the index has no number).`;
  const trades = 'Only pools with a stored trade in the last 24 hours are ranked here; pools with liquidity but no trade are in New and By liquidity.';
  if (q.kind === 'gainers') return `${trades} Gainers also need ${'$' + GAINER_MIN_LIQUIDITY_USD.toLocaleString('en-US')}+ of liquidity, ${GAINER_MIN_TRADES}+ trades and a pool older than 10 minutes. ${total} of the ${rankedAmong ?? total} busiest pools are up in this window. ${liq}`;
  if (q.kind === 'trending' && rankedAmong !== undefined) return `${trades} Ranked among the ${rankedAmong} busiest pools. ${liq}`;
  return `${trades} ${liq}`;
}

let supplyColumnMissingUntil = 0;
let flagsColumnMissingUntil = 0;
/** Test hook. */
let logoColumnMissingUntil = 0;
export const resetSupplyColumnMemory = (): void => {
  supplyColumnMissingUntil = 0;
  flagsColumnMissingUntil = 0;
  logoColumnMissingUntil = 0;
};

/** The database says a column is not there (PostgREST answers 400); any other failure is a dropped connection or a busy server, not a missing column. */
const isMissingColumn = (e: unknown): boolean => e instanceof Error && /answered 400\b/.test(e.message);

/** The token rows of up to fifty keys, with the supply and mint-flag columns when the database has them (an older one is asked again in five minutes). */
async function readTokenRows(reader: Reader, keys: readonly string[], now: number): Promise<{ rows: unknown[] }> {
  // A request that fails for any reason but a missing column is tried once more: one dropped request among the forty a list needs must not look
  // like a missing column and switch the mint flags off for five minutes.
  const ask = async (path: string): Promise<{ rows: unknown[] }> => {
    try {
      return await reader.get(path, false);
    } catch (e) {
      if (isMissingColumn(e)) throw e;
      return reader.get(path, false);
    }
  };
  if (logoColumnMissingUntil <= now && supplyColumnMissingUntil <= now && flagsColumnMissingUntil <= now) {
    try {
      return await ask(tokenPath(keys, true, true, true));
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      // migration 0032 not applied yet: lists without the index's logos for a while
      logoColumnMissingUntil = now + 300_000;
    }
  }
  if (supplyColumnMissingUntil <= now && flagsColumnMissingUntil <= now) {
    try {
      return await ask(tokenPath(keys, true, true));
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      flagsColumnMissingUntil = now + 300_000;
    }
  }
  if (supplyColumnMissingUntil <= now) {
    try {
      return await ask(tokenPath(keys, true));
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      // The database has not got the supply column yet (migration 0022 not applied): list without market caps, and do not ask again for a while.
      supplyColumnMissingUntil = now + 300_000;
    }
  }
  return ask(tokenPath(keys));
}

/**
 * Solana lists read this many of the best-ranked pools (the database's own order), keep each symbol's best few, check at most SOLANA_CHECK of
 * them with Jupiter, and page through what is buyable. A window of only 300 was filled by a few tickers repeated dozens of times (one had 17
 * pools), and once the repeats were dropped a handful of rows were left.
 */
export const SOLANA_READ = 3_000;
/** Rows the database answers to one request, whatever limit is asked (Supabase and PostgREST stop at a thousand): a longer window is read page by page. */
export const SOLANA_PAGE = 1_000;
/** The most pools asked about at a time: three requests of a hundred, because the free service allows only a few requests at once. */
export const SOLANA_CHECK = 300;
/** A symbol's pools that are looked at: a drained first pool must not hide a good second one, but fifteen copies are not all asked about. */
export const PER_SYMBOL = 3;

/** Keeps each symbol's best-ranked few, in order. */
export function limitPerSymbol<T extends { row: MarketRow }>(list: readonly T[], most: number): T[] {
  const count = new Map<string, number>();
  return list.filter((x) => {
    const k = x.row.symbol.trim().toLowerCase();
    if (k === '') return true;
    const n = (count.get(k) ?? 0) + 1;
    count.set(k, n);
    return n <= most;
  });
}

/** One row per symbol, the best-ranked kept: a list of tokens people can buy does not need five copies of "ANT". The rest are found by search. */
export function dedupeSymbols<T extends { row: MarketRow }>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  return list.filter((x) => {
    const k = x.row.symbol.trim().toLowerCase();
    if (k === '') return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The pools of the given Solana tokens, deepest first (the first of a token is the one its row shows). */
export function poolsOfMintsPath(mints: readonly string[]): string {
  const list = mints.map((m) => m.replace(/[^A-Za-z0-9]/g, '')).join(',');
  return `mi_pools?select=${POOL_SELECT}&chain=eq.solana&base=in.(${list})&state=eq.active&paused=is.false&liquidity_usd=gte.${DUST_LIQUIDITY_USD}&liquidity_usd=lte.${MAX_PLAUSIBLE_LIQUIDITY_USD}&order=liquidity_usd.desc.nullslast,key.desc&limit=${Math.min(1000, mints.length * 6)}`;
}

export async function readList(reader: Reader, q: ListQuery, now: number, tradable?: TradableCheck, ranking?: RankingSource, own = false, readFlags?: MintFlagReader): Promise<ListAnswer> {
  const wrap = (rows: MarketRow[], total: number, rankedAmong?: number): ListAnswer => ({ rows, total, page: q.page, size: q.size, pages: Math.max(1, Math.ceil(total / q.size)), ...(rankedAmong === undefined ? {} : { rankedAmong }), note: listNote(q, total, rankedAmong) });
  /** What each token's mint still allows, by address (null: not read), filled as rows are built. */
  const flags = new Map<string, number | null>();
  const toRows = async (records: PoolRecord[]): Promise<{ row: MarketRow; rec: PoolRecord }[]> => {
    const keys = new Set<string>();
    for (const p of records) {
      keys.add(`${p.chain}:${p.base}`);
      keys.add(`${p.chain}:${p.quote}`);
    }
    const tokens = new Map<string, TokenInfo>();
    const all = [...keys];
    const groups: string[][] = [];
    for (let i = 0; i < all.length; i += 50) groups.push(all.slice(i, i + 50));
    // Five lookups at a time: a list of a thousand pools needs about forty, and one after another each is a round trip to the data server.
    for (let i = 0; i < groups.length; i += 5) {
      const gotten = await Promise.all(groups.slice(i, i + 5).map((g) => readTokenRows(reader, g, now)));
      for (const got of gotten) for (const t of got.rows as { key: string; symbol: string; name: string; decimals: number; total_supply?: string | null; mint_flags?: number | null; logo_url?: string | null }[]) tokens.set(t.key, t);
    }
    const out: { row: MarketRow; rec: PoolRecord }[] = [];
    for (const rec of records) {
      flags.set(rec.base, tokens.get(`${rec.chain}:${rec.base}`)?.mint_flags ?? null);
      const row = rowFromRecord(rec, tokens, now);
      if (row) out.push({ row, rec });
    }
    return out;
  };
  /** The best-ranked Solana pools in the database's own order (or the candidates' ranking), read once however many branches look at them. */
  let rawMemo: { row: MarketRow; rec: PoolRecord }[] | null = null;
  // Pools under the buyable floor can never pass, so they are not read at all: the window is filled with pools that can, and the tokens whose
  // freeze flag matters are the ones of those pools (the rest are read last, and must not hold up the switch to the own rule).
  const floored: ListQuery = { ...q, minLiquidityUsd: Math.max(q.minLiquidityUsd, BUYABLE_MIN_LIQUIDITY_USD) };
  // Solana's Trending (the default ranking, with the own rule) is ordered by momentum (solana/trending.ts), so it needs the wide window of pools whatever
  // tab it is on, not only the busiest few hundred that the other windows' candidates would be.
  const momentum = own && q.chain === 'solana' && q.kind === 'trending' && q.sort === 'rank' && !q.bullish;
  const solanaRaw = async (): Promise<{ row: MarketRow; rec: PoolRecord }[]> =>
    (rawMemo ??= usesCandidates(q) && !momentum
      ? rankCandidates(q, await toRows((await reader.get(candidatePath(floored, now), false)).rows as PoolRecord[]))
      : dedupeTokens(
          (
            await toRows(
              (await Promise.all(Array.from({ length: Math.ceil(SOLANA_READ / SOLANA_PAGE) }, (_, i) => reader.get(sqlPath({ ...floored, page: i + 1, size: SOLANA_PAGE }, now), false)))).flatMap((r) => r.rows as PoolRecord[]),
            )
          ).filter((x) => !isUnsafeLooking(x.row, x.rec)),
        ));
  if (own && q.chain === 'solana') {
    // Buyable by Aretia's own rule (solana/buyable.ts), in Aretia's own order. Used once the mint flags have been read for most tokens; until
    // then (the column or the first supply pass is not there yet) the checks below stand in.
    const raw = await solanaRaw();
    // The mints the indexer has not recorded flags for are read from the chain now, so the list does not depend on the indexer's pass having run
    // (a node that refused requests, a database column not added yet), and does not fall back on an outside service's opinion.
    if (readFlags) {
      const missing = raw.map((x) => x.row.address).filter((a) => (flags.get(a) ?? null) === null);
      if (missing.length > 0) {
        const got = await readFlags(missing).catch(() => null);
        if (got) for (const [mint, f] of got) if (f !== null) flags.set(mint, f);
      }
    }
    const read = raw.filter((x) => (flags.get(x.row.address) ?? null) !== null).length;
    if (raw.length > 0 && read * 2 >= raw.length) {
      const exempt = new Set(chainConfig('solana').quoteTokens.map((t) => t.address));
      const buyable = raw.filter((x) => ownBuyable(x.row, flags.get(x.row.address), exempt));
      // Trending: the tokens whose trading is speeding up come first, best first; every other token that can be bought follows in the database's order (by
      // value traded), so the list is as long as Top and a tab is never left with a few dozen. The best-placed token of a symbol stays.
      const scored = momentum ? buyable.map((x) => ({ x, s: trendingScore(x.row, q.window) })) : [];
      const ranked = momentum
        ? [
            ...scored
              .filter((e) => e.s > 0)
              .sort((a, b) => b.s - a.s)
              .map((e) => e.x),
            ...scored.filter((e) => e.s <= 0).map((e) => e.x),
          ]
        : buyable;
      const speedingUp = scored.filter((e) => e.s > 0).length;
      const kept = dedupeSymbols(ranked);
      const start = (q.page - 1) * q.size;
      const a = wrap(kept.slice(start, start + q.size).map((x) => x.row), kept.length, raw.length);
      return { ...a, note: `${a.note} Only tokens that can be bought now are listed, by Aretia's own checks: $${BUYABLE_MIN_LIQUIDITY_USD.toLocaleString('en-US')}+ of liquidity in the pool's SOL or dollar side, no freeze authority on the token, and no wash-trading signs. ${kept.length} of the ${raw.length} best-ranked pools pass.${q.kind === 'top' || q.kind === 'trending' ? ' Volume is what Aretia has read from the chain since it began following each pool, so a pool it began following recently shows less than it really traded, and the order here can differ from true volume.' : ''}${momentum ? ` Trending puts the tokens whose trading is speeding up first (${speedingUp} now): the value traded in the window, boosted by how much busier it is than the token's average pace over the day. The rest follow by value traded.` : ''}` };
    }
  }
  if (ranking && q.chain === 'solana' && (q.kind === 'top' || q.kind === 'trending') && q.sort === 'rank' && !q.bullish) {
    // Order and choice from Jupiter's own top-traded or trending list; each row is Aretia's own reading of the token's deepest pool.
    const ranked = await ranking(q.kind, q.kind === 'top' ? 'h24' : q.window);
    if (ranked) {
      const pools = (await reader.get(poolsOfMintsPath(ranked.mints), false)).rows as PoolRecord[];
      const deepest = new Map<string, PoolRecord>();
      for (const p of pools) if (!deepest.has(p.base)) deepest.set(p.base, p);
      const built = await toRows(ranked.mints.flatMap((m) => (deepest.has(m) ? [deepest.get(m)!] : [])));
      const kept = dedupeSymbols(built.filter((x) => !isUnsafeLooking(x.row, x.rec) && isBuyable(ranked.byMint.get(x.row.address))));
      if (kept.length > 0) {
        const start = (q.page - 1) * q.size;
        const a = wrap(kept.slice(start, start + q.size).map((x) => x.row), kept.length, ranked.mints.length);
        return { ...a, note: `Ranked by what is traded ${q.kind === 'trending' ? 'and trending' : ''} across every venue; the figures in each row are Aretia's own reading of the token's deepest pool. Only tokens that can be swapped now (at least $${TRADABLE_MIN_LIQUIDITY_USD.toLocaleString('en-US')} of liquidity, not flagged as suspicious, no freeze authority) and that Aretia's index has a pool for: ${kept.length} of Jupiter's ${ranked.mints.length}.` };
      }
    }
  }
  if (tradable && q.chain === 'solana') {
    // Only what can be bought now: the best-ranked pools are checked with Jupiter and the list is paged from what passes.
    const raw = await solanaRaw();
    const examined = limitPerSymbol(raw, PER_SYMBOL).slice(0, SOLANA_CHECK);
    const checked = await tradable(examined.map((x) => x.row.address));
    // Jupiter could not be reached: the list is shown as it was, not emptied.
    const kept = checked ? dedupeSymbols(examined.filter((x) => isBuyable(checked.get(x.row.address)))) : raw;
    const start = (q.page - 1) * q.size;
    const a = wrap(kept.slice(start, start + q.size).map((x) => x.row), kept.length, raw.length);
    return checked ? { ...a, note: `${a.note} Only tokens that can be swapped now are listed: $${TRADABLE_MIN_LIQUIDITY_USD.toLocaleString('en-US')}+ of liquidity, not flagged as suspicious, no freeze authority. ${kept.length} of the ${examined.length} pools checked pass (the ${raw.length} best-ranked, with each symbol's ${PER_SYMBOL} best asked about).` } : a;
  }
  if (usesCandidates(q)) {
    const got = await reader.get(candidatePath(q, now), false);
    const ranked = rankCandidates(q, await toRows(got.rows as PoolRecord[]));
    const start = (q.page - 1) * q.size;
    return wrap(ranked.slice(start, start + q.size).map((x) => x.row), ranked.length, got.rows.length);
  }
  const got = await reader.get(sqlPath(q, now), true);
  const built = await toRows(got.rows as PoolRecord[]);
  // The page keeps the order the database gave it; unsafe-looking and repeated tokens are dropped from it.
  const safe = dedupeTokens(built.filter((x) => !isUnsafeLooking(x.row, x.rec)));
  return wrap(safe.map((x) => x.row), got.total ?? safe.length);
}

/** A Reader over PostgREST (the Market Indexer's database). */
export function postgrestReader(base: string, headers: Record<string, string>, fetchImpl: typeof fetch, signal?: AbortSignal): Reader {
  return {
    async get(path, wantCount) {
      const res = await fetchImpl(`${base.replace(/\/$/, '')}/rest/v1/${path}`, { signal, headers: { ...headers, accept: 'application/json', ...(wantCount ? { prefer: 'count=exact' } : {}) } });
      if (!res.ok) throw new Error(`The Market Indexer database answered ${res.status}.`);
      const rows = (await res.json()) as unknown[];
      const total = wantCount ? /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] : undefined;
      return { rows: Array.isArray(rows) ? rows : [], total: total ? Number(total) : null };
    },
  };
}
