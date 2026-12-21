/**
 * Which pool the chart shows, and what the header says about it, both taken from DexScreener, because the chart itself
 * is DexScreener's. Using one source for both is what keeps the header and the chart saying the same thing: the header
 * names the exact pair that is drawn (for example "SOL / USDC") and quotes the price of that pair's first token.
 *
 * Choosing the pool: a chart prices the pair's FIRST token, so the pool chosen is, whenever there is a reasonable one,
 * one where the token being looked at is that first token (a chart of USDC shows USDC, not SOL priced in USDC). A
 * pool is "reasonable" if it holds at least 5% of the money of the deepest pool paired with a major token (and at least $1,000),
 * so a tiny pool is never preferred to a real one, and a pool against a made-up token cannot push the real ones out. Among those, pools paired with a major token (a main stablecoin or the wrapped native
 * coin) come first, then depth: a pool's reported liquidity can be inflated by a made-up token on the other side.
 * Only if the token is never the first token anywhere does it fall back to the deepest pool, and then the header says
 * plainly which pair is drawn.
 *
 * Only the token's address goes to the service. Nothing about the wallet does.
 */
import { normalizeTokenRef } from '../core/token.js';
import { SwingsError, type ChainId } from '../core/types.js';
import { choosePricePool, DEXSCREENER_CHAIN, GECKO_NETWORK, MAJOR_POOL_MIN_LIQUIDITY_USD, majorsOf, type PoolInfo } from './pool.js';

export interface DexPair {
  chainId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  quoteToken?: { address?: string; symbol?: string; name?: string };
  priceUsd?: string | number;
  priceChange?: Partial<Record<'m5' | 'h1' | 'h6' | 'h24', number | string>>;
  volume?: Partial<Record<'m5' | 'h1' | 'h6' | 'h24', number | string>>;
  marketCap?: number | string;
  fdv?: number | string;
  pairCreatedAt?: number;
  liquidity?: { usd?: number | string };
  txns?: { h24?: { buys?: number; sells?: number } };
  info?: { imageUrl?: string };
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const lc = (v: string | undefined): string => (v ?? '').toLowerCase();
const cleanSymbol = (v: unknown): string => (typeof v === 'string' ? [...v].filter((c) => c.charCodeAt(0) > 31).join('').trim().slice(0, 20) : '');

export interface ChosenPair {
  p: DexPair;
  isBase: boolean;
  liq: number;
  /** The pool is paired with a major token and deep enough to count (charts/pool.ts `choosePricePool`). False: say the price is not major-backed. */
  majorBacked: boolean;
}

/** Chooses the pair for a token from DexScreener's list of pairs. Pure. */
export function chooseDexPair(chain: ChainId, address: string, pairs: unknown): ChosenPair | null {
  if (!Array.isArray(pairs)) return null;
  const slug = DEXSCREENER_CHAIN[chain];
  const token = chain === 'solana' ? address : address.toLowerCase();
  const same = (a: string | undefined): boolean => (chain === 'solana' ? (a ?? '') === token : lc(a) === token);
  const majors = majorsOf(chain);
  const usable = (pairs as DexPair[])
    .filter((p) => p && p.chainId === slug && typeof p.pairAddress === 'string' && /^[A-Za-z0-9]{20,}$/.test(p.pairAddress) && p.baseToken && p.quoteToken && (same(p.baseToken.address) || same(p.quoteToken.address)))
    .map((p) => ({ p, isBase: same(p.baseToken!.address), liq: num(p.liquidity?.usd) ?? 0, major: majors.has(lc(same(p.baseToken!.address) ? p.quoteToken!.address : p.baseToken!.address)), vol: num(p.volume?.h24) ?? 0 }))
    // Deepest first, then busiest, so equal depth is settled by trading.
    .sort((a, b) => b.liq - a.liq || b.vol - a.vol);
  if (usable.length === 0) return null;
  // The chart prefers a pool where the token is the first token (the chart is then of the token itself) when one holds real money.
  const base = usable.filter((x) => x.isBase && x.liq >= MAJOR_POOL_MIN_LIQUIDITY_USD);
  const chosen = choosePricePool(base.length > 0 ? base : usable) ?? choosePricePool(usable);
  if (!chosen) return null;
  const best = chosen.pool;
  return { p: best.p, isBase: best.isBase, liq: best.liq, majorBacked: chosen.majorBacked };
}

/** Picks the pair to draw for a token. Pure. */
export function pickDexPair(chain: ChainId, address: string, pairs: unknown): PoolInfo | null {
  const chosen = chooseDexPair(chain, address, pairs);
  if (!chosen) return null;
  const { p, isBase, liq } = chosen;
  const price = num(p.priceUsd);
  const buys = p.txns?.h24?.buys;
  const sells = p.txns?.h24?.sells;
  const baseSymbol = cleanSymbol(p.baseToken!.symbol) || 'Token';
  const quoteSymbol = cleanSymbol(p.quoteToken!.symbol) || 'Token';
  const image = p.info?.imageUrl;
  return {
    network: GECKO_NETWORK[chain],
    pool: p.pairAddress!,
    poolName: `${baseSymbol} / ${quoteSymbol}`,
    priceUsd: price !== null && price > 0 ? price : null,
    change24h: num(p.priceChange?.h24),
    volume24hUsd: num(p.volume?.h24),
    liquidityUsd: liq > 0 ? liq : null,
    trades24h: typeof buys === 'number' && typeof sells === 'number' ? buys + sells : null,
    baseSymbol,
    quoteSymbol,
    ...(typeof p.baseToken!.address === 'string' ? { baseAddress: p.baseToken!.address } : {}),
    ...(typeof p.quoteToken!.address === 'string' ? { quoteAddress: p.quoteToken!.address } : {}),
    targetIsBase: isBase,
    icon: typeof image === 'string' && /^https:\/\//.test(image) ? image : null,
  };
}

export interface PoolFinder {
  find(chain: ChainId, address: string, signal?: AbortSignal, fresh?: boolean): Promise<PoolInfo>;
}

export class DexScreenerPoolFinder implements PoolFinder {
  private readonly cache = new Map<string, { at: number; info: PoolInfo }>();

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    private readonly base = 'https://api.dexscreener.com',
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 20_000,
  ) {}

  async find(chain: ChainId, address: string, signal?: AbortSignal, fresh = false): Promise<PoolInfo> {
    const ref = normalizeTokenRef(chain, address);
    if (!ref) throw new SwingsError('invalid', 'That is not a valid token address.');
    const key = `${chain}:${ref.address}`;
    const hit = this.cache.get(key);
    if (hit && !fresh && this.now() - hit.at < this.ttlMs) return hit.info;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/tokens/v1/${DEXSCREENER_CHAIN[chain]}/${encodeURIComponent(ref.address)}`, { headers: { accept: 'application/json' }, signal });
    } catch {
      throw new SwingsError('provider-failed', 'The price service could not be reached. It may be busy; try again in a minute.');
    }
    if (!res.ok) throw new SwingsError('provider-failed', res.status === 429 ? 'The price service is busy. Try again in a minute.' : `The price service answered ${res.status}.`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new SwingsError('provider-failed', 'The price service returned something unreadable.');
    }
    const info = pickDexPair(chain, ref.address, body);
    if (!info) throw new SwingsError('no-route', 'No trading pool was found for this token.');
    this.cache.set(key, { at: this.now(), info });
    return info;
  }
}

/** The token page's finder: asks Aretia's server first (shared, cached answers), and DexScreener directly only when the server cannot answer. */
/**
 * Aretia's own Market Indexer (GET /api/v1/tokens/{chain}/{address}): the token's deepest pool there. It knows pools DexScreener has not
 * listed (new and small tokens shown in Discover from the index), so a token page opened from Discover always has a chart.
 */
export class IndexPoolFinder implements PoolFinder {
  constructor(private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  async find(chain: ChainId, address: string, signal?: AbortSignal): Promise<PoolInfo> {
    const ref = chain === 'solana' ? address : address.toLowerCase();
    let res: Response;
    try {
      res = await this.fetchImpl(`/api/v1/tokens/${chain}/${encodeURIComponent(ref)}`, { headers: { accept: 'application/json' }, ...(signal ? { signal } : {}) });
    } catch {
      throw new SwingsError('provider-failed', 'Aretia’s market index could not be reached.');
    }
    if (res.status === 404) throw new SwingsError('no-route', 'No trading pool was found for this token.');
    if (!res.ok) throw new SwingsError('provider-failed', `Aretia’s market index answered ${res.status}.`);
    const body = (await res.json().catch(() => null)) as { data?: { markets?: unknown[] } } | null;
    type Side = { address?: unknown; symbol?: unknown };
    const m = (body?.data?.markets ?? []).find((x): x is { address: string; base: Side; quote: Side } => {
      const r = x as { address?: unknown; base?: Side; quote?: Side; state?: unknown };
      return typeof r?.address === 'string' && !!r.base && !!r.quote && r.state !== 'paused';
    });
    if (!m) throw new SwingsError('no-route', 'No trading pool was found for this token.');
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
    const baseAddress = str(m.base.address);
    const baseSymbol = str(m.base.symbol);
    const quoteSymbol = str(m.quote.symbol);
    const quoteAddress = str(m.quote.address);
    return {
      network: chain,
      pool: m.address,
      poolName: `${baseSymbol ?? '?'} / ${quoteSymbol ?? '?'}`,
      priceUsd: null,
      change24h: null,
      volume24hUsd: null,
      liquidityUsd: null,
      trades24h: null,
      ...(baseSymbol ? { baseSymbol } : {}),
      ...(quoteSymbol ? { quoteSymbol } : {}),
      ...(baseAddress ? { baseAddress } : {}),
      ...(quoteAddress ? { quoteAddress } : {}),
      targetIsBase: (baseAddress ?? '').toLowerCase() === ref.toLowerCase(),
    };
  }
}

export class AretiaPoolFinder implements PoolFinder {
  constructor(
    private readonly server: PoolFinder = new DexScreenerPoolFinder(undefined, '/api/swings-poolfind'),
    private readonly direct: PoolFinder = new DexScreenerPoolFinder(),
    private readonly index: PoolFinder = new IndexPoolFinder(),
  ) {}

  async find(chain: ChainId, address: string, signal?: AbortSignal, fresh = false): Promise<PoolInfo> {
    try {
      return await this.fromDexScreener(chain, address, signal, fresh);
    } catch (e) {
      // DexScreener has no pool (or could not answer): Aretia's own index may know one. Its answer stands only when it has one.
      if (signal?.aborted || (e instanceof SwingsError && e.code === 'invalid')) throw e;
      try {
        return await this.index.find(chain, address, signal, fresh);
      } catch {
        throw e;
      }
    }
  }

  private async fromDexScreener(chain: ChainId, address: string, signal?: AbortSignal, fresh = false): Promise<PoolInfo> {
    try {
      return await this.server.find(chain, address, signal, fresh);
    } catch (e) {
      // "No pool" and "not an address" are real answers; only a server that could not answer falls back.
      if (signal?.aborted || (e instanceof SwingsError && e.code !== 'provider-failed')) throw e;
      return this.direct.find(chain, address, signal, fresh);
    }
  }
}
