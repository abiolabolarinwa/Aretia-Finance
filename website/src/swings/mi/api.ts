/**
 * The versioned public read API, as pure routing over a MiStore. `api/_marketIndexer.ts` wraps it with HTTP concerns (env, rate
 * limit, headers, cron, admin). Every answer is `{ data, meta }`; an error is `{ error: { code, message } }`.
 *
 *   GET /api/v1                                         index of endpoints
 *   GET /api/v1/status                                  chains, DEXs, evidence levels, adapter health
 *   GET /api/v1/pools/new                               newest markets (filters: chain, dex, state, maxAgeHours, q; pagination: limit, cursor)
 *   GET /api/v1/pools/trending                          ranked by guarded activity; paid placements are returned separately in `promoted`
 *   GET /api/v1/pools/top                               by 24h dollar volume (filters: chain; pagination)
 *   GET /api/v1/pools/gainers                           biggest price rises over `window` (m5, h1, h6, h24), with liquidity and trade floors
 *   GET /api/v1/pools/search?q=                         by symbol, name, token or pool address
 *   GET /api/v1/pools/{chain}/{address}                 one market, numbers recomputed from stored trades
 *   GET /api/v1/pools/{chain}/{address}/trades          recent trades (limit, before)
 *   GET /api/v1/pools/{chain}/{address}/candles         OHLCV from trades (tf, limit, before)
 *   GET /api/v1/tokens/{chain}/{address}                a token and every market it is in
 */
import { networkFreshness } from './freshness.js';
import { FEATURED } from '../../data/featured.js';
import { sharedPoolHealth } from '../rpc/pool.js';
import { FEATURED_LABEL, FEATURED_NOTE, featuredNow, tokenHref } from '../../lib/featured.js';
import { chainConfig, isMiChain, MI_CHAINS, type MiChain } from './chains.js';
import { allSpecs, SOLANA_PLANNED, SOLANA_SPECS } from './dexes.js';
import { poolDto, tokenDto } from './dto.js';
import { isSolanaAddress } from './solana/accounts.js';
import { isPoolState, POOL_STATES, type MiPool, type MiToken, type PoolState } from './types.js';
import { buildCandleRows, computeStats, RECENT_TRADE_LIMIT, trendingScore } from './stats.js';
import { parseRaw } from './math.js';
import type { MiStore } from './store.js';

export interface ApiRequest {
  /** Path segments after /api/v1. */
  path: string[];
  query: Record<string, string | undefined>;
  now: number;
}
export interface ApiResponse {
  status: number;
  body: unknown;
  /** Seconds the answer may be shared by a cache; 0 means not at all. */
  cacheSeconds: number;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const EVM_POOL = /^0x(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;
export const MAX_LIMIT = 100;
export const DEFAULT_LIMIT = 25;
const TF_SECONDS: Readonly<Record<string, number>> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3_600, '4h': 14_400, '1d': 86_400 };

const err = (status: number, code: string, message: string): ApiResponse => ({ status, body: { error: { code, message } }, cacheSeconds: 0 });
const ok = (data: unknown, now: number, cacheSeconds: number, extra: Record<string, unknown> = {}): ApiResponse => ({ status: 200, body: { data, meta: { version: 'v1', generatedAt: new Date(now).toISOString(), ...extra } }, cacheSeconds });

function intParam(v: string | undefined, def: number, min: number, max: number): number | null {
  if (v === undefined || v === '') return def;
  // Up to ten digits: a unix time in seconds (the `before` of trades and candles) has ten.
  if (!/^\d{1,10}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

export async function handleRead(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const [a, b, c, d] = req.path;
  if (a === undefined) return indexResponse(req.now);
  if (a === 'status' && b === undefined) return status(store, req);
  if (a === 'trades' && b === 'live' && c === undefined) return liveTrades(store, req);
  if (a === 'pools') {
    if (b === 'new' && c === undefined) return listNew(store, req);
    if (b === 'trending' && c === undefined) return trending(store, req);
    if ((b === 'top' || b === 'gainers') && c === undefined) return ranked(store, req, b);
    if (b === 'search' && c === undefined) return search(store, req);
    if (b !== undefined && c !== undefined) {
      const ref = parseRef(b, c, true);
      if ('error' in ref) return ref.error;
      if (d === undefined) return poolDetail(store, req, ref);
      if (d === 'trades') return poolTrades(store, req, ref);
      if (d === 'candles') return poolCandles(store, req, ref);
    }
  }
  if (a === 'tokens' && b !== undefined && c !== undefined && d === undefined) {
    const ref = parseRef(b, c);
    return 'error' in ref ? ref.error : tokenDetail(store, req, ref);
  }
  if (a === 'tokens' && b !== undefined && c === undefined) return tokenUniverse(store, req, b);
  return err(404, 'not-found', 'No such endpoint. GET /api/v1 lists them.');
}

interface Ref {
  chain: MiChain;
  address: string;
}
function parseRef(chain: string, address: string, pool = false): Ref | { error: ApiResponse } {
  if (!isMiChain(chain)) return { error: err(400, 'bad-chain', `chain must be one of: ${MI_CHAINS.join(', ')}.`) };
  if (chain === 'solana') return isSolanaAddress(address) ? { chain, address } : { error: err(400, 'bad-address', 'address must be a base58 Solana address.') };
  if (!(pool ? EVM_POOL : EVM_ADDRESS).test(address)) return { error: err(400, 'bad-address', pool ? 'pool must be a 0x-prefixed address (40 hex digits) or Uniswap V4 pool id (64).' : 'address must be a 0x-prefixed 40-hex-digit address.') };
  return { chain, address: address.toLowerCase() };
}

function indexResponse(now: number): ApiResponse {
  return ok(
    {
      endpoints: [
        'GET /api/v1/status',
        'GET /api/v1/trades/live',
        'GET /api/v1/pools/new',
        'GET /api/v1/pools/trending',
        'GET /api/v1/pools/top',
        'GET /api/v1/pools/gainers',
        'GET /api/v1/pools/search?q=',
        'GET /api/v1/pools/{chain}/{address}',
        'GET /api/v1/pools/{chain}/{address}/trades',
        'GET /api/v1/pools/{chain}/{address}/candles',
        'GET /api/v1/tokens/{chain}/{address}',
        'GET /api/v1/tokens/{chain}?limit=: the addresses of the chain\'s tradable tokens, deepest liquidity first',
      ],
      docs: '/docs/market-indexer-api',
    },
    now,
    300,
  );
}

/**
 * The tokens of one chain that can be traded, as bare addresses, deepest liquidity first. A wallet is checked against this list on the
 * chain itself (see walletHoldingsScan.ts), so the list is public, shared and kept for a quarter of an hour.
 */
async function tokenUniverse(store: MiStore, req: ApiRequest, chain: string): Promise<ApiResponse> {
  if (!isMiChain(chain)) return err(400, 'bad-chain', `chain must be one of: ${MI_CHAINS.join(', ')}.`);
  if (chain === 'solana') return err(400, 'bad-chain', 'Solana wallets are read from their token accounts; this list is for Ethereum-style chains.');
  const limit = intParam(req.query.limit, 2000, 1, 5000);
  if (limit === null) return err(400, 'bad-limit', 'limit must be a whole number from 1 to 5000.');
  const addresses = await store.tokenUniverse(chain, limit);
  return ok({ chain, count: addresses.length, addresses }, req.now, 900);
}

/** An error message that is safe to show: links and long tokens (a node URL, an API key) are replaced, and it is cut short. */
export function publicError(message: string): string {
  return message.replace(/https?:\/\/\S+/gi, '[node]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]').replace(/\s+/g, ' ').trim().slice(0, 160);
}

async function status(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const health = await store.listHealth();
  const byAdapter = new Map(health.map((h) => [h.adapterId, h]));
  const disabled = await store.disabledAdapters();
  const specs: { id: string; name: string; chain: MiChain; kind: string; where: string; evidence: string; discovery: string }[] = [
    ...allSpecs().map((x) => ({ id: x.id, name: x.name, chain: x.chain as MiChain, kind: x.kind, where: x.factory, evidence: x.evidence, discovery: 'creation' })),
    ...SOLANA_SPECS.map((x) => ({ id: x.id, name: x.name, chain: 'solana' as MiChain, kind: x.kind, where: x.program, evidence: x.evidence, discovery: x.discovery })),
  ];
  const dexes = specs.map((s) => {
    const h = byAdapter.get(s.id);
    const running = h !== undefined;
    const fresh = h?.lastSuccessAt !== null && h?.lastSuccessAt !== undefined && req.now - h.lastSuccessAt < 15 * 60_000;
    return {
      id: s.id,
      name: s.name,
      chain: s.chain,
      kind: s.kind,
      // The factory contract (EVM) or the program id (Solana).
      address: s.where,
      evidence: s.evidence,
      /** 'creation': new pools are found as they are created. 'on-request': a pool joins the index when someone opens it. */
      discovery: s.discovery,
      state: disabled.has(s.id) ? 'disabled' : !running ? 'not-running' : fresh && (h.consecutiveFailures ?? 0) === 0 ? 'ok' : (h.consecutiveFailures ?? 0) > 0 ? 'failing' : 'stale',
      lagBlocks: h?.lagBlocks ?? null,
      checkpoint: h?.checkpoint ?? null,
      lastSuccessAt: h?.lastSuccessAt ? new Date(h.lastSuccessAt).toISOString() : null,
      // Why the last run failed, so an operator can tell a slow node from a bug. Addresses and keys are removed: a node URL carries its key.
      ...((h?.consecutiveFailures ?? 0) > 0 && h?.lastError ? { lastError: publicError(h.lastError), failures: h.consecutiveFailures } : {}),
    };
  });
  const chains = MI_CHAINS.map((id) => {
    const cfg = chainConfig(id);
    const mine = dexes.filter((x) => x.chain === id);
    const proven = mine.filter((x) => x.evidence === 'live-verified' || x.evidence === 'fixture-tested');
    return {
      id,
      name: cfg.name,
      confirmations: cfg.confirmations,
      adapters: mine.length,
      // "supported" means an adapter exists whose decoders were proven on real data; it does not mean the adapter is switched on.
      supported: proven.length > 0,
      running: mine.filter((x) => x.state === 'ok').length,
    };
  });
  // How each shared node of the RPC Pool has been doing in this process (host names only), so a failing or cooling node can be seen.
  // One plain verdict per network, counting how far behind the chain each exchange is (freshness.ts), for the status page.
  return ok({ chains, networks: networkFreshness(dexes, req.now), dexes, rpc: sharedPoolHealth(), notIndexed: SOLANA_PLANNED.map((p) => ({ id: p.id, name: p.name, program: p.program, evidence: p.status, note: p.note })), states: POOL_STATES }, req.now, 15);
}

async function tokensFor(store: MiStore, pools: readonly MiPool[]): Promise<Map<string, MiToken>> {
  const keys = new Set<string>();
  for (const p of pools) {
    keys.add(`${p.chain}:${p.base}`);
    keys.add(`${p.chain}:${p.quote}`);
  }
  return store.getTokens([...keys]);
}

function parseStates(raw: string | undefined, def: PoolState[]): PoolState[] | ApiResponse {
  if (raw === undefined || raw === '') return def;
  const parts = raw.split(',').map((x) => x.trim());
  if (parts.length > POOL_STATES.length || !parts.every(isPoolState)) return err(400, 'bad-state', `state must be a comma list of: ${POOL_STATES.join(', ')}.`);
  return parts as PoolState[];
}

function chainFilter(raw: string | undefined): MiChain | undefined | ApiResponse {
  if (raw === undefined || raw === '') return undefined;
  return isMiChain(raw) ? raw : err(400, 'bad-chain', `chain must be one of: ${MI_CHAINS.join(', ')}.`);
}
const isResponse = (v: unknown): v is ApiResponse => typeof v === 'object' && v !== null && 'status' in v && 'cacheSeconds' in v;

function cleanQuery(q: string | undefined): string | null | undefined {
  if (q === undefined || q === '') return undefined;
  const t = q.trim().slice(0, 64);
  return /^[\p{L}\p{N} ._:$-]{1,64}$/u.test(t) ? t : null;
}

async function listNew(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const limit = intParam(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  if (limit === null) return err(400, 'bad-limit', `limit must be 1 to ${MAX_LIMIT}.`);
  const chain = chainFilter(req.query.chain);
  if (isResponse(chain)) return chain;
  const states = parseStates(req.query.state, ['active']);
  if (isResponse(states)) return states;
  const hours = intParam(req.query.maxAgeHours, 0, 0, 24 * 365);
  if (hours === null) return err(400, 'bad-age', 'maxAgeHours must be a whole number of hours.');
  const q = cleanQuery(req.query.q);
  if (q === null) return err(400, 'bad-query', 'q may hold letters, digits, space and . _ : $ - only (64 characters at most).');
  const dex = req.query.dex && /^[a-z]{3,20}$/.test(req.query.dex) ? req.query.dex : undefined;
  if (req.query.dex && !dex) return err(400, 'bad-dex', 'dex must be a lower-case family name such as pancakeswap.');
  const page = await store.listPools({ sort: 'newest', limit, cursor: req.query.cursor ?? null, chain, states, dex, text: q, createdAfter: hours ? req.now - hours * 3_600_000 : undefined });
  const tokens = await tokensFor(store, page.pools);
  return ok(page.pools.map((p) => poolDto(p, tokens, req.now)), req.now, 10, { nextCursor: page.nextCursor, limit });
}

async function search(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const q = cleanQuery(req.query.q);
  if (q === undefined || q === null) return err(400, 'bad-query', 'q is required: letters, digits, space and . _ : $ - only (64 characters at most).');
  const limit = intParam(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  if (limit === null) return err(400, 'bad-limit', `limit must be 1 to ${MAX_LIMIT}.`);
  const chain = chainFilter(req.query.chain);
  if (isResponse(chain)) return chain;
  const states = parseStates(req.query.state, ['active', 'awaiting_liquidity', 'inactive']);
  if (isResponse(states)) return states;
  const page = await store.listPools({ sort: 'volume24h', limit, cursor: req.query.cursor ?? null, chain, states, text: q });
  const tokens = await tokensFor(store, page.pools);
  return ok(page.pools.map((p) => poolDto(p, tokens, req.now)), req.now, 10, { nextCursor: page.nextCursor, limit, query: q });
}

/**
 * A market whose activity looks washed or dead (owner 2026-12-13: copycat tokens with tens of millions in "volume" from a few dozen
 * trades and an unmoved price filled Trending): the price moved under 0.1% in 24 hours on real volume, the average trade is over
 * $250,000, or it fell 90% or more in a day. Pure.
 */
export function looksWashed(s: { change: { h24: number | null }; volumeUsd: { h24: number | null }; buys: { h24: number }; sells: { h24: number } }): boolean {
  const ch = s.change.h24;
  const vol = s.volumeUsd.h24 ?? 0;
  const trades = s.buys.h24 + s.sells.h24;
  if (ch !== null && ch <= -90) return true;
  if (vol >= 50_000 && (ch === null || Math.abs(ch) < 0.1)) return true;
  if (trades > 0 && vol / trades > 250_000) return true;
  return false;
}

async function trending(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const limit = intParam(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  if (limit === null) return err(400, 'bad-limit', `limit must be 1 to ${MAX_LIMIT}.`);
  const chain = chainFilter(req.query.chain);
  if (isResponse(chain)) return chain;
  // Each network's busiest pools are read on its own (when no network is asked for), so one network's copycats cannot fill the list.
  const pages = chain ? [await store.listPools({ sort: 'volume24h', limit: 100, chain, states: ['active'] })] : await Promise.all(MI_CHAINS.map((c) => store.listPools({ sort: 'volume24h', limit: 60, chain: c, states: ['active'] })));
  const scored = pages
    .flatMap((pg) => pg.pools)
    .filter((p) => !p.paused && p.stats && !p.stats.reservesOnly && !looksWashed(p.stats))
    .map((p) => ({ p, score: trendingScore({ stats: p.stats!, createdAt: p.createdAt, now: req.now }) }))
    .filter((x): x is { p: MiPool; score: number } => x.score !== null)
    .sort((x, y) => y.score - x.score);
  const tokens = await tokensFor(store, scored.map((x) => x.p));
  // One market per ticker: copycats share a ticker, and the best-scored one is kept.
  const tickers = new Set<string>();
  const rows = scored
    .map((x) => poolDto(x.p, tokens, req.now))
    .filter((r) => !r.base.nameFlags.includes('hidden-offensive'))
    .filter((r) => {
      const t = (r.base.symbol ?? '').trim().toUpperCase();
      if (!t) return true;
      if (tickers.has(t)) return false;
      tickers.add(t);
      return true;
    })
    .slice(0, limit)
    .map((r, i) => ({ rank: i + 1, ...r }));
  // Paid placements are never ranked and never mixed into the list: they come back on their own, with their label.
  const promoted = featuredNow(FEATURED, req.now).map((i) => ({ label: FEATURED_LABEL, id: i.id, chain: i.chain, token: i.token, title: i.title, blurb: i.blurb, href: tokenHref(i) }));
  return ok({ ranked: rows, promoted, promotedNote: FEATURED_NOTE }, req.now, 15, {
    limit,
    method: 'Pools are ranked on one-hour dollar volume and trade count, discounted for one-sided flow, one trade dominating volume, few distinct accounts and volume far above liquidity. Pools that look wash-traded (an unmoved price on real volume, or over $250,000 a trade on average) or fell 90% in a day are left out, and only one market per ticker is shown. Pools under 10 minutes old, with fewer than 5 trades in the hour, fewer than 3 accounts in 24 hours, under $1,000 liquidity, or without a known dollar value are not ranked.',
  });
}

const WINDOWS_OK = ['m5', 'h1', 'h6', 'h24'] as const;
type WindowKey = (typeof WINDOWS_OK)[number];
export const GAINERS = { minLiquidityUsd: 1_000, minTrades24h: 5, minMakers24h: 3, minAgeMs: 10 * 60_000 } as const;

/** `top`: busiest by dollar volume, paged. `gainers`: the biggest rises over a window among markets with real liquidity and trading. */
async function ranked(store: MiStore, req: ApiRequest, which: 'top' | 'gainers'): Promise<ApiResponse> {
  const limit = intParam(req.query.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
  if (limit === null) return err(400, 'bad-limit', `limit must be 1 to ${MAX_LIMIT}.`);
  const chain = chainFilter(req.query.chain);
  if (isResponse(chain)) return chain;
  if (which === 'top') {
    const page = await store.listPools({ sort: 'volume24h', limit, cursor: req.query.cursor ?? null, chain, states: ['active'] });
    const tokens = await tokensFor(store, page.pools);
    return ok(page.pools.filter((p) => p.stats && !p.stats.reservesOnly).map((p) => poolDto(p, tokens, req.now)), req.now, 15, { nextCursor: page.nextCursor, limit });
  }
  const win = (req.query.window ?? 'h24') as WindowKey;
  if (!WINDOWS_OK.includes(win)) return err(400, 'bad-window', `window must be one of: ${WINDOWS_OK.join(', ')}.`);
  const page = await store.listPools({ sort: 'volume24h', limit: 100, chain, states: ['active'] });
  const rows = page.pools
    .filter((p) => {
      const s = p.stats;
      if (!s || s.reservesOnly || req.now - p.createdAt < GAINERS.minAgeMs) return false;
      const change = s.change[win];
      return change !== null && change > 0 && (s.liquidityUsd ?? 0) >= GAINERS.minLiquidityUsd && s.buys.h24 + s.sells.h24 >= GAINERS.minTrades24h && s.makers24h >= GAINERS.minMakers24h;
    })
    .sort((a, b) => (b.stats!.change[win] ?? 0) - (a.stats!.change[win] ?? 0))
    .slice(0, limit);
  const tokens = await tokensFor(store, rows);
  return ok(rows.map((p) => poolDto(p, tokens, req.now)), req.now, 15, { limit, window: win, method: `Markets with at least $${GAINERS.minLiquidityUsd} of liquidity, ${GAINERS.minTrades24h} trades and ${GAINERS.minMakers24h} accounts in 24 hours, older than 10 minutes, ranked by price change over the window.` });
}

async function loadPool(store: MiStore, ref: Ref): Promise<MiPool | null> {
  return (await store.getPools([`${ref.chain}:${ref.address}`])).get(`${ref.chain}:${ref.address}`) ?? null;
}

async function poolDetail(store: MiStore, req: ApiRequest, ref: Ref): Promise<ApiResponse> {
  // The store is on another continent from the function, so every call that has to wait for another costs a full round trip. Only the
  // pool itself is needed before the rest can be asked; the rest are asked together.
  const pool = await loadPool(store, ref);
  if (!pool || pool.paused) return err(404, 'not-found', 'No such market.');
  // Numbers are recomputed from the stored trades so the page is never older than the last indexed block.
  const since = Math.floor(req.now / 1000) - 86_400;
  const [recent, prior, siblingPage, healthRows] = await Promise.all([
    store.windowTrades(pool.chain, pool.address, since, RECENT_TRADE_LIMIT),
    store.lastTradeBefore(pool.chain, pool.address, since),
    store.listPools({ sort: 'liquidity', limit: 20, tokenKey: `${pool.chain}:${pool.base}`, states: ['active', 'awaiting_liquidity', 'inactive'] }),
    store.listHealth(),
  ]);
  const fresh: MiPool = pool.stats ? { ...pool, stats: computeStats(pool, recent, prior, req.now, { quoteUsd: pool.stats.quoteUsd }, parseRaw(pool.reserveQuote)) ?? pool.stats } : pool;
  const siblings = siblingPage.pools.filter((p) => p.key !== pool.key);
  const tokens = await tokensFor(store, [fresh, ...siblings]);
  const health = healthRows.find((h) => h.adapterId === pool.adapterId);
  return ok({ pool: poolDto(fresh, tokens, req.now), otherMarketsOfToken: siblings.map((p) => poolDto(p, tokens, req.now)) }, req.now, 5, {
    indexedThroughBlock: health?.checkpoint ?? null,
    lagBlocks: health?.lagBlocks ?? null,
  });
}

/**
 * The newest trades on every indexed market (or one chain), each with its dollar value, token, network and exchange: the Social page's
 * live trades. `min` keeps only trades worth at least that many dollars (default 1,000; 0 keeps all). Kept 5 seconds.
 */
async function liveTrades(store: MiStore, req: ApiRequest): Promise<ApiResponse> {
  const chainQ = req.query.chain;
  if (chainQ !== undefined && !isMiChain(chainQ)) return err(400, 'bad-chain', `chain must be one of: ${MI_CHAINS.join(', ')}.`);
  const limit = intParam(req.query.limit, 40, 1, 100);
  const min = intParam(req.query.min, 1000, 0, 10_000_000);
  if (limit === null) return err(400, 'bad-limit', 'limit must be 1 to 100.');
  if (min === null) return err(400, 'bad-min', 'min must be 0 to 10000000.');
  const trades = await store.latestTrades(chainQ ?? null, 600);
  const pools = await store.getPools([...new Set(trades.map((t) => `${t.chain}:${t.pool}`))]);
  const tokens = await store.getTokens([...new Set([...pools.values()].map((p) => `${p.chain}:${p.base}`))]);
  const out: unknown[] = [];
  for (const t of trades) {
    const p = pools.get(`${t.chain}:${t.pool}`);
    const quoteUsd = p?.stats?.quoteUsd ?? null;
    if (!p || p.paused || quoteUsd === null) continue;
    const usd = (Number(t.quoteAmount) / 10 ** p.quoteDecimals) * quoteUsd;
    if (!Number.isFinite(usd) || usd < min) continue;
    const tok = tokens.get(`${p.chain}:${p.base}`);
    out.push({
      id: `${t.chain}:${t.pool}:${t.id}`,
      chain: t.chain,
      pool: t.pool,
      dex: p.dex,
      side: t.side,
      usd: Math.round(usd * 100) / 100,
      priceUsd: p.stats?.priceUsd ?? null,
      unix: t.time,
      account: t.maker,
      token: { address: p.base, symbol: tok?.symbol ?? '', name: tok?.name ?? '', logo: tok?.logoUrl ?? null },
    });
    if (out.length >= limit) break;
  }
  return ok(out, req.now, 2, { limit, min, chain: chainQ ?? null });
}

async function poolTrades(store: MiStore, req: ApiRequest, ref: Ref): Promise<ApiResponse> {
  const limit = intParam(req.query.limit, 50, 1, 200);
  const before = req.query.before === undefined ? undefined : intParam(req.query.before, 0, 1, 4_102_444_800);
  // The rows and the pool are asked at the same time (one round trip, not two); the pool is checked first for the answer.
  const asked = limit === null || before === null ? null : store.recentTrades(ref.chain, ref.address, limit, before === 0 ? undefined : before);
  asked?.catch(() => undefined);
  const pool = await loadPool(store, ref);
  if (!pool || pool.paused) return err(404, 'not-found', 'No such market.');
  if (limit === null) return err(400, 'bad-limit', 'limit must be 1 to 200.');
  if (before === null) return err(400, 'bad-before', 'before must be a unix time in seconds.');
  const rows = await asked!;
  const data = rows.map((t) => ({ id: t.id, time: new Date(t.time * 1000).toISOString(), unix: t.time, side: t.side, price: t.price, baseAmount: t.baseAmount, quoteAmount: t.quoteAmount, block: t.block, account: t.maker }));
  return ok(data, req.now, 5, { limit, baseDecimals: pool.baseDecimals, quoteDecimals: pool.quoteDecimals, nextBefore: rows.length === limit ? rows[rows.length - 1]!.time : null });
}

async function poolCandles(store: MiStore, req: ApiRequest, ref: Ref): Promise<ApiResponse> {
  const tf = req.query.tf ?? '5m';
  const seconds = TF_SECONDS[tf];
  const limit = seconds ? intParam(req.query.limit, 300, 1, 1000) : null;
  const before = seconds && limit !== null ? (req.query.before === undefined ? Math.floor(req.now / 1000) + seconds : intParam(req.query.before, 0, 1, 4_102_444_800)) : null;
  // The trades and the pool are asked at the same time (one round trip, not two); the pool is checked first for the answer.
  const asked = seconds && limit !== null && before !== null ? store.tradesSince(ref.chain, ref.address, before - limit * seconds, 10_000) : null;
  asked?.catch(() => undefined);
  const pool = await loadPool(store, ref);
  if (!pool || pool.paused) return err(404, 'not-found', 'No such market.');
  if (!seconds) return err(400, 'bad-timeframe', `tf must be one of: ${Object.keys(TF_SECONDS).join(', ')}.`);
  if (limit === null) return err(400, 'bad-limit', 'limit must be 1 to 1000.');
  if (before === null) return err(400, 'bad-before', 'before must be a unix time in seconds.');
  const trades = (await asked!).filter((t) => t.time < before);
  const rows = buildCandleRows(trades, seconds, pool.quoteDecimals);
  // Candles are priced in the quote token. They are in dollars only when that token is a dollar stablecoin; a pool quoted in the native
  // coin is NOT converted at today's rate (that would invent history).
  const q = chainConfig(pool.chain).quoteTokens.find((x) => x.address === pool.quote);
  const unit = q?.role === 'usd' ? 'usd' : 'quote';
  return ok(rows, req.now, 10, { timeframe: tf, unit, quoteSymbol: q?.symbol ?? null, format: '[unixSeconds, open, high, low, close, volumeInQuote]', complete: trades.length < 10_000 });
}

async function tokenDetail(store: MiStore, req: ApiRequest, ref: Ref): Promise<ApiResponse> {
  const key = `${ref.chain}:${ref.address}`;
  const token = (await store.getTokens([key])).get(key);
  if (!token) return err(404, 'not-found', 'This token has no indexed market.');
  const pools = (await store.listPools({ sort: 'liquidity', limit: 50, tokenKey: key })).pools.filter((p) => !p.paused);
  const tokens = await tokensFor(store, pools);
  const quotes = chainConfig(ref.chain).quoteTokens.map((q) => q.address);
  return ok({ token: tokenDto(token, ref.address, token.decimals, quotes.includes(ref.address)), firstSeenAt: new Date(token.firstSeenAt).toISOString(), firstTradeAt: token.firstTradeAt ? new Date(token.firstTradeAt).toISOString() : null, markets: pools.map((p) => poolDto(p, tokens, req.now)) }, req.now, 10);
}
