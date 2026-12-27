/**
 * The data behind Aretia's TradingView chart: candles for one pool from GeckoTerminal's public OHLCV service, shaped
 * for TradingView's datafeed interface. Only the pool address (and the network it is on) is sent; nothing about the
 * wallet is.
 *
 * TradingView's library types are not imported here: the library is licensed code that is fetched at build time and
 * is not in the repository, so the few shapes used are written out below. Pure apart from the injected fetch and timers,
 * so it is tested without the library.
 */
import type { ChainId } from '../core/types.js';
import { DEXSCREENER_CHAIN, GECKO_NETWORK } from './pool.js';
import { CancelledRead, spaced } from './geckoGate.js';
import { fetchTrades, type Trade } from './trades.js';
import { markRouteDown, markRouteUp, routeIsDown } from './upstreamHealth.js';
import { trackMarket } from '../mi/clientRows.js';

/** The name Aretia's candle route is remembered under while it is failing. */
const CANDLES_ROUTE = 'candles';
/** The chart's reads go ahead of the trades table's in the queue for GeckoTerminal. */
const CHART_PRIORITY = 1;

/** One bar in the shape TradingView reads: `time` in milliseconds, volume in US dollars. */
export interface TvBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface Resolution {
  /** GeckoTerminal's timeframe and its aggregate (candles of `aggregate` x timeframe). */
  tf: 'minute' | 'hour' | 'day';
  aggregate: number;
  seconds: number;
}

/** What the chart's interval buttons offer, and how each maps onto the service. */
export const RESOLUTIONS: Readonly<Record<string, Resolution>> = {
  '1': { tf: 'minute', aggregate: 1, seconds: 60 },
  '5': { tf: 'minute', aggregate: 5, seconds: 300 },
  '15': { tf: 'minute', aggregate: 15, seconds: 900 },
  '60': { tf: 'hour', aggregate: 1, seconds: 3600 },
  '240': { tf: 'hour', aggregate: 4, seconds: 14_400 },
  '1D': { tf: 'day', aggregate: 1, seconds: 86_400 },
};
export const SUPPORTED_RESOLUTIONS = Object.keys(RESOLUTIONS);

/** The service answers at most this many candles per request. */
const MAX_PER_REQUEST = 1000;
/** About 30 requests a minute are allowed per visitor, so live updates are polled gently. */
const LIVE_POLL_MS = 20_000;
const CACHE_MS = 8_000;

/** Where the candles on screen came from, so the chart can say so. */
export type CandleSource = 'aretia-index' | 'geckoterminal' | 'geckoterminal-stale' | 'trades';
export interface CandleMeta {
  source: CandleSource;
  /** A sentence about how the numbers were made, when that matters (converted to dollars, built from trades). */
  note?: string;
  /** Shown on the chart when the candles are not in the unit asked for, such as "Price in WBNB". */
  badge?: string;
}
interface Read {
  bars: TvBar[];
  meta: CandleMeta;
}

/** What the chart is told after a load, to show a badge, a message instead of an empty chart, or a log price axis. */
export interface ChartStatus {
  kind: 'ok' | 'empty' | 'failed';
  source?: CandleSource;
  note?: string;
  badge?: string;
  /** The candles span more than a thousandfold in price (a pool that rugged or just launched): a log axis keeps them readable. */
  wideRange?: boolean;
  message?: string;
}

export interface PoolChartOptions {
  chain: ChainId;
  pool: string;
  /** Which token of the pool the chart prices: the first ("base") or the second ("quote"). */
  token?: 'base' | 'quote';
  /**
   * The address of the token the chart prices. Two sources can order a pool's tokens differently (DexScreener may call WBNB the first
   * token where GeckoTerminal calls USDT the first), so "base" is checked against the candle answer's own token list and the other side is
   * asked for when it is the one that matches. Without it the side is taken as given.
   */
  target?: string;
  /** The name shown on the chart, such as "DOPE / USD". */
  label: string;
  /** Prices in US dollars (the default), or in the other token of the pool. */
  currency?: 'usd' | 'token';
  /** A recent price, used only to choose how many decimals the price scale shows. */
  priceHint?: number | null;
  exchange?: string | null;
  /**
   * 'aretia': the pool is one Aretia's own Market Indexer follows, so candles come from its stored on-chain trades
   * (/api/swings-ohlcv?source=aretia). An outside source never stands in for, or overrides, candles the indexer has: once it has
   * answered with candles for this chart, only it is asked. But the index follows a pool without necessarily holding its trade history
   * (it lists far more pools than it follows swaps for), so while it has no candle at all for the pool, the usual outside sources are
   * read instead and the chart says so ("Source: GeckoTerminal"), rather than showing an empty chart for a market that has candles.
   */
  source?: 'aretia';
}

export interface TvSymbolInfo {
  name: string;
  ticker: string;
  description: string;
  type: string;
  session: string;
  timezone: string;
  exchange: string;
  listed_exchange: string;
  format: 'price';
  minmov: number;
  pricescale: number;
  has_intraday: boolean;
  has_daily: boolean;
  has_weekly_and_monthly: boolean;
  supported_resolutions: string[];
  volume_precision: number;
  data_status: 'streaming';
}

interface PeriodParams {
  from: number;
  to: number;
  countBack?: number;
  firstDataRequest: boolean;
}

/** The part of TradingView's IBasicDataFeed that this chart uses. */
export interface TvDatafeed {
  /** Starts reading the first candles for an interval now, before the chart asks for them. Optional: the chart works without it. */
  warm?(resolution: string): void;
  onReady(cb: (config: Record<string, unknown>) => void): void;
  searchSymbols(input: string, exchange: string, type: string, cb: (r: unknown[]) => void): void;
  resolveSymbol(name: string, onResolve: (info: TvSymbolInfo) => void, onError: (reason: string) => void): void;
  getBars(info: TvSymbolInfo, resolution: string, params: PeriodParams, onResult: (bars: TvBar[], meta: { noData: boolean }) => void, onError: (reason: string) => void): void;
  subscribeBars(info: TvSymbolInfo, resolution: string, onTick: (bar: TvBar) => void, uid: string): void;
  unsubscribeBars(uid: string): void;
  /** Where the recent prices begin (see recentStart) and where all the history begins, in ms, for the candles read so far; null when there is no such zoom. */
  zoomRange?(): { recent: number; all: number; before: number } | null;
  /** The first candle the chart opened with (ms) and how many there were; null before the first load. */
  opened?(): { first: number; count: number; step: number } | null;
}

/** Decimals for the price scale: enough for four significant digits, from $60,000 coins down to $0.0000004 ones. */
export function priceScaleFor(price: number | null | undefined): number {
  if (!price || !Number.isFinite(price) || price <= 0) return 1e6;
  const decimals = Math.min(15, Math.max(2, 3 - Math.floor(Math.log10(price))));
  return 10 ** decimals;
}

/** Reads GeckoTerminal's candle list ([seconds, open, high, low, close, volume], newest first) into bars, oldest first. Pure. */
export function parseBars(body: unknown): TvBar[] {
  const list = (body as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  const bars = new Map<number, TvBar>();
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const [ts, o, h, l, c, v] = row.map(Number) as [number, number, number, number, number, number];
    if (![ts, o, h, l, c].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < l) continue;
    bars.set(ts, { time: ts * 1000, open: o, high: h, low: l, close: c, volume: Number.isFinite(v) && v > 0 ? v : 0 });
  }
  return tameOutliers([...bars.values()].sort((a, b) => a.time - b.time));
}

/**
 * Bad prints out of a pool (a dust trade at a silly price, a trade read with the wrong decimals) drew candles from $0.08 to $10,000
 * on a $59 coin and squashed the real chart into a line. Each candle is judged against the median close of the candles around it:
 * a candle whose open or close is more than 3x away is dropped, and a wick is cut to at most 50% beyond its body and that median.
 * Real moves survive: the median follows the price as it goes, a few candles behind at most. Pure.
 */
export function tameOutliers(bars: TvBar[], window = 10, bodyX = 3, wickX = 1.5): TvBar[] {
  if (bars.length < 5) return bars;
  const closes = bars.map((b) => b.close);
  const out: TvBar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const near = closes.slice(Math.max(0, i - window), Math.min(closes.length, i + window + 1)).sort((x, y) => x - y);
    const ref = near[Math.floor(near.length / 2)]!;
    const b = bars[i]!;
    const far = (v: number): boolean => v > ref * bodyX || v < ref / bodyX;
    if (far(b.open) || far(b.close)) continue;
    // A wick may reach as far as its neighbours' wicks usually do (4× their median, at least 2%), never past wickX: one bad print in a
    // pool (a 58 → 88 wick on SOL) no longer stretches the whole chart.
    const lo = Math.max(0, i - window), hi = Math.min(bars.length, i + window + 1);
    const ups: number[] = [], downs: number[] = [];
    for (let j = lo; j < hi; j++) {
      if (j === i) continue;
      const n = bars[j]!;
      ups.push(n.high / Math.max(n.open, n.close) - 1);
      downs.push(1 - n.low / Math.min(n.open, n.close));
    }
    const med = (v: number[]): number => (v.sort((x, y) => x - y), v[Math.floor(v.length / 2)] ?? 0);
    const upX = Math.min(wickX, 1 + Math.max(0.02, 4 * Math.max(0, med(ups))));
    const downX = Math.min(wickX, 1 / Math.max(1 / wickX, 1 - Math.max(0.02, 4 * Math.max(0, med(downs)))));
    const top = Math.max(b.open, b.close) * upX;
    const bottom = Math.min(b.open, b.close) / downX;
    out.push({ ...b, high: Math.min(b.high, top), low: Math.max(b.low, bottom) });
  }
  return out;
}

/**
 * Which source an Aretia endpoint answer came from, and how its dollar prices were made. A pool quoted in WETH, WBNB or the like has its
 * candles converted with the quote coin's price at the time of each candle; the note names the reference pool and the time of its newest
 * trade. Texts come from the server and are only ever shown as plain text. Pure.
 */
/**
 * The side ("base" or "quote") of GeckoTerminal's pool that holds the target token, read from the `meta` of a candle answer.
 * The side asked for is kept when the answer does not say, or when it already holds the target. Pure.
 */
export function sideFromMeta(body: unknown, target: string | undefined, asked: 'base' | 'quote'): 'base' | 'quote' {
  if (!target) return asked;
  const m = (body as { meta?: { base?: { address?: unknown }; quote?: { address?: unknown } } } | null)?.meta;
  const norm = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');
  const t = target.toLowerCase();
  const base = norm(m?.base?.address);
  const quote = norm(m?.quote?.address);
  const asking = asked === 'base' ? base : quote;
  const other = asked === 'base' ? quote : base;
  if (!asking || asking === t) return asked;
  return other === t ? (asked === 'base' ? 'quote' : 'base') : asked;
}

/** A time in seconds as a date, or null for one no calendar has (formatting such a date throws). */
const dateOf = (seconds: unknown): Date | null => {
  const d = new Date(typeof seconds === 'number' ? seconds * 1000 : Number.NaN);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function metaFromBody(body: unknown, fallback: CandleSource): CandleMeta {
  const meta = metaOf(body, fallback);
  // A quiet market: the index sent its last trades before the window asked for, and says when the last one was.
  const last = dateOf((body as { lastTradeAt?: unknown } | null)?.lastTradeAt);
  if (!last) return meta;
  const when = last.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { ...meta, note: `No trades since ${when}: the chart shows the last ones.${meta.note ? ` ${meta.note}` : ''}` };
}

function metaOf(body: unknown, fallback: CandleSource): CandleMeta {
  const b = body as { source?: unknown; unit?: unknown; reference?: { label?: unknown; price?: unknown; at?: unknown } } | null;
  const source: CandleSource = b?.source === 'aretia-index' || b?.source === 'geckoterminal' || b?.source === 'geckoterminal-stale' ? b.source : fallback;
  const ref = b?.reference;
  const refAt = dateOf(ref?.at);
  if (source === 'aretia-index' && b?.unit === 'usd-converted' && typeof ref?.label === 'string' && typeof ref.price === 'number' && Number.isFinite(ref.price) && refAt) {
    const at = refAt.toISOString().slice(11, 16);
    const label = ref.label.slice(0, 40);
    return { source, note: `Aretia's market index. Dollar prices are converted from the pool's quote coin with the ${label} pool's price at the time of each candle (latest reference $${ref.price.toPrecision(5)} at ${at} UTC).` };
  }
  if (source === 'aretia-index') return { source, note: "Aretia's market index (trades read from the chain)." };
  if (source === 'geckoterminal-stale') return { source, note: 'GeckoTerminal, as of a little while ago: the service is not answering right now.' };
  return { source };
}

/**
 * Candles from the trades the Transactions table lists, newest window only: a candle per period that had a trade, in dollars (the trade's
 * own dollar price) or in the pool's other token (the amounts exchanged). A trade with no price in the unit asked for is skipped, never
 * guessed. Oldest first. Pure.
 */
export function barsFromTrades(trades: readonly Trade[], seconds: number, currency: 'usd' | 'token'): TvBar[] {
  const bars = new Map<number, TvBar>();
  const ordered = [...trades].sort((a, b) => a.t - b.t);
  for (const t of ordered) {
    const price = currency === 'usd' ? (t.priceUsd !== null && t.priceUsd > 0 ? t.priceUsd : t.usd > 0 && t.tokenAmount > 0 ? t.usd / t.tokenAmount : null) : t.tokenAmount > 0 && t.quoteAmount > 0 ? t.quoteAmount / t.tokenAmount : null;
    if (price === null || !Number.isFinite(price) || price <= 0) continue;
    const volume = currency === 'usd' ? (Number.isFinite(t.usd) && t.usd > 0 ? t.usd : 0) : Number.isFinite(t.quoteAmount) && t.quoteAmount > 0 ? t.quoteAmount : 0;
    const time = Math.floor(t.t / 1000 / seconds) * seconds * 1000;
    const bar = bars.get(time);
    if (bar) {
      bar.high = Math.max(bar.high, price);
      bar.low = Math.min(bar.low, price);
      bar.close = price;
      bar.volume += volume;
    } else bars.set(time, { time, open: price, high: price, low: price, close: price, volume });
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
}

/**
 * Where "the recent prices" begin: the time (ms) of the first candle of the run that ends at the newest one and stays within `factor`
 * times of the newest price, in either direction. A pool that rugged or launched at a thousand times today's price has a recent run
 * that starts after the move; zooming to it makes today's candles readable. Null when the whole history is one run (nothing to
 * zoom to), or when the recent run is shorter than `minBars` candles. Pure.
 */
export function recentStart(bars: readonly TvBar[], factor = 10, minBars = 3): number | null {
  const last = bars[bars.length - 1];
  if (!last || !(last.close > 0)) return null;
  let first = bars.length - 1;
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i]!;
    if (b.high > last.close * factor || b.low < last.close / factor) break;
    first = i;
  }
  if (first === 0 || bars.length - first < minBars) return null;
  return bars[first]!.time;
}

/** True when the candles' highest high is more than a thousand times their lowest low. Pure. */
export function hasWideRange(bars: readonly TvBar[]): boolean {
  if (bars.length === 0) return false;
  let hi = 0;
  let lo = Number.POSITIVE_INFINITY;
  for (const b of bars) {
    hi = Math.max(hi, b.high);
    lo = Math.min(lo, b.low);
  }
  return lo > 0 && hi / lo > 1000;
}

/** The last candle's price follows the pool's live price this often: about 86 reads a minute (and about as many for the token page's numbers), against the 300 a minute DexScreener allows a visitor. */
const LIVE_PRICE_MS = 700;
/** The price poll waits while the live stream has delivered a price this recently (the stream pushes at most about once a second, so a longer wait would leave the chart behind the board). */
const STREAM_QUIET_MS = 1_200;
/** How often an index-served pool's candles are re-read. */
const INDEX_POLL_MS = 5_000;
/** After a live reading, the candle data's own close is not trusted over it for this long (candle data runs a little behind). */
const LIVE_PRICE_TRUST_MS = 12_000;

const positive = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * The price of the charted token from DexScreener's pair answer. The answer prices the pair's first token in dollars and
 * in the second token; the other three cases follow from those two numbers. Null when the answer lacks what is needed. Pure.
 */
export function livePriceFrom(body: unknown, side: 'base' | 'quote', currency: 'usd' | 'token'): number | null {
  const pair = (body as { pairs?: { priceUsd?: unknown; priceNative?: unknown }[] } | null)?.pairs?.[0];
  const usd = positive(pair?.priceUsd);
  const native = positive(pair?.priceNative);
  if (side === 'base') return currency === 'usd' ? usd : native;
  if (currency === 'usd') return usd !== null && native !== null ? usd / native : null;
  return native !== null ? 1 / native : null;
}

/**
 * Moves the candle on screen to a new price, or starts a new one when a new candle period has begun. A reading that jumps
 * to a third or triple of the last price in one step is a glitch in the source, not a market move, and is ignored. Pure.
 */
/**
 * Joins candles the way DexScreener draws them: each opens where the one before closed, its high and low stretched to take that in.
 * The index starts a candle at the period's first trade, so a quiet market drew gaps between candles and lone dashes. Pure.
 */
export function joinBars(bars: readonly TvBar[], before?: TvBar | null): TvBar[] {
  let prev = before?.close;
  return bars.map((b) => {
    const open = prev !== undefined && prev > 0 ? prev : b.open;
    prev = b.close;
    return { ...b, open, high: Math.max(b.high, open), low: Math.min(b.low, open) };
  });
}

export function applyLivePrice(current: TvBar | null, price: number, slotMs: number): TvBar | null {
  if (current && current.time > slotMs) return null;
  if (current && (price > current.close * 3 || price < current.close / 3)) return null;
  if (current && current.time === slotMs) return { ...current, close: price, high: Math.max(current.high, price), low: Math.min(current.low, price) };
  const open = current?.close ?? price;
  return { time: slotMs, open, high: Math.max(open, price), low: Math.min(open, price), close: price, volume: 0 };
}

/**
 * History loads try this many times before giving up. Direct reads are already spaced about two seconds apart by the gate, so
 * the extra wait before a retry is short.
 */
const LOAD_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;

/** If Aretia's own candle endpoint has not answered in this long, GeckoTerminal is read directly as well and the first good answer wins. */
const HEDGE_MS = 700;

/** How many candles an early read (see `warm`) asks for: more than the chart's first request, so it can serve it. */
const WARM_LIMIT = 500;

/** Candles already read, shared by every datafeed so a read started early serves the chart that opens a moment later. */
const store = new Map<string, { at: number; bars: TvBar[]; limit: number }>();
/** Where each stored read came from. */
const metaStore = new Map<string, CandleMeta>();
const inFlight = new Map<string, { limit: number; promise: Promise<TvBar[]> }>();

/** For tests, and for a page that wants a clean slate. */
export function resetCandleStore(): void {
  store.clear();
  metaStore.clear();
  inFlight.clear();
}

/**
 * Whichever of two reads gives a good answer first. A read that fails only counts against it if the other fails as well, and
 * then the direct read's own error is the one reported, since that is the more useful message. Pure apart from the promises.
 */
function firstGood(server: Promise<Read | null>, direct: Promise<Read>): Promise<Read> {
  return new Promise<Read>((resolve, reject) => {
    let failed = 0;
    let directError: unknown = new Error('The price service could not be reached.');
    const oneFailed = (): void => {
      if (++failed === 2) reject(directError);
    };
    server.then((read) => (read && read.bars.length > 0 ? resolve(read) : oneFailed()), oneFailed);
    direct.then(resolve, (e: unknown) => {
      directError = e;
      oneFailed();
    });
  });
}

export function createPoolDatafeed(
  o: PoolChartOptions,
  deps: {
    fetchImpl?: typeof fetch;
    base?: string;
    now?: () => number;
    pollMs?: number;
    sleep?: (ms: number) => Promise<void>;
    /** Aretia's own shared, cached candle endpoint (/api/swings-ohlcv). Asked first; GeckoTerminal is asked directly only if it fails. */
    /** Fill the time before the index's first candle from the usual source (default on). */
    fillOlder?: boolean;
    viaServer?: string;
    /** Tests and tools only: also read GeckoTerminal from the browser when Aretia's route fails. The site never sets it. */
    directBackup?: boolean;
    /** How often the pool's live price is read to move the last candle, in milliseconds; 0 turns it off. */
    livePriceMs?: number;
    dexBase?: string;
    /** Called when the chart's first load of candles fails for good (after its own retries), so the chart can be started again. */
    onLoadFailed?: (message: string) => void;
    /**
     * A push source for the pool's price in dollars (Aretia's live market stream), used to move the last candle the moment the index writes a
     * new price, at most once a second. Returns a function that stops it. Only dollar prices of the first token come from it.
     */
    liveSource?: (onPrice: (usd: number) => void, side: 'base' | 'quote') => () => void;
    /** False while the chart is on a part of the page nobody can see (a collapsed panel): live reads then pause, as they do for a hidden tab. */
    visible?: () => boolean;
    /** Called after each first load with what the chart is showing: its source, a note, or why it has nothing. */
    onStatus?: (status: ChartStatus) => void;
    /** False turns off building candles from the trades table when every source fails. */
    tradesFallback?: boolean;
    /** For tests: the trades reader. */
    tradesImpl?: typeof fetchTrades;
    /** How long Aretia's endpoint has to answer before GeckoTerminal is also read directly, in milliseconds. */
    hedgeMs?: number;
    /** Ask the index to follow a pool it does not know (default true). */
    trackUnknown?: boolean;
    /** Wait before asking Aretia's route once more when every source failed. */
    serverRetryMs?: number;
    /** How long Aretia's own index is waited for before the outside sources are also read (default 600). */
    indexerHeadStartMs?: number;
    /** True once the chart this datafeed serves has been closed: reads still waiting their turn for GeckoTerminal are then dropped. */
    cancelled?: () => boolean;
  } = {},
): TvDatafeed {
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const base = deps.base ?? 'https://api.geckoterminal.com/api/v2';
  const now = deps.now ?? Date.now;
  const pollMs = deps.pollMs ?? LIVE_POLL_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const network = GECKO_NETWORK[o.chain];
  const side = o.token ?? 'base';
  /** The side GeckoTerminal's own answer says holds the target token (see `target`); starts as the side asked for. */
  let geckoSide: 'base' | 'quote' = side;
  const currency = o.currency ?? 'usd';
  /** Shown beside the symbol in the chart's legend, like "DOPE / USD · 15 · aretiafinance.com". */
  const exchange = o.exchange ?? 'aretiafinance.com';
  const hedgeMs = deps.hedgeMs ?? HEDGE_MS;
  const serverRetryMs = deps.serverRetryMs ?? 1500;
  const timers = new Map<string, ReturnType<typeof setInterval>>();
  /** Where the newest read came from (see `candles`). */
  let lastMeta: CandleMeta | null = null;
  /** Per interval: the time of the oldest candle the pool has, once a short answer showed there is nothing before it. */
  const exhausted = new Map<string, number>();
  /** Per interval: the newest candle loaded, where live price readings start from. */
  const newest = new Map<string, TvBar>();
  const priceTimers = new Map<string, ReturnType<typeof setInterval>>();
  const streamStops = new Map<string, () => void>();
  const livePriceMs = deps.livePriceMs ?? LIVE_PRICE_MS;
  const dexBase = deps.dexBase ?? 'https://api.dexscreener.com';
  /** Pools the indexer said it does not follow, and until when not to ask again. */
  const indexerUnknown = new Map<string, number>();
  const INDEXER_UNKNOWN_MS = 15_000;
  const INDEXER_HEAD_START_MS = deps.indexerHeadStartMs ?? 600;
  /** True once the index has given an indexed pool's chart candles: from then on no outside source is asked for it. */
  let indexHadBars = false;
  /** Windows the index answered for and said it holds no trades in: a real answer, not a failed load, so the chart is not started again for it. */
  const indexEmpty = new Set<string>();
  const windowKey = (res: Resolution, beforeSec: number): string => `${res.tf}|${res.aggregate}|${currency}|${beforeSec}`;

  /** The pool's price right now, from DexScreener's pair service (it updates within seconds and allows plenty of requests). Null on any failure. */
  async function fetchLivePrice(): Promise<number | null> {
    try {
      const response = await fetchImpl(`${dexBase}/latest/dex/pairs/${DEXSCREENER_CHAIN[o.chain]}/${encodeURIComponent(o.pool)}`, { headers: { accept: 'application/json' } });
      return response.ok ? livePriceFrom(await response.json(), side, currency) : null;
    } catch {
      return null;
    }
  }

  /**
   * Candles from Aretia's own Market Indexer, tried first for a pool that is not flagged as indexed: if the indexer follows the pool it has
   * stored its trades from the chain, so no outside service is needed. Returns the bars when it has some, otherwise null (it does not follow
   * the pool, has no trades in this window, or could not answer) and the caller reads the usual outside sources. A pool it does not know is
   * remembered for 15 seconds (a pool that was just added on request is then picked up soon), so the question is not asked again for each window. Never marks the shared route as down: "unknown pool"
   * is a normal answer, and the route also serves pools that are indexed.
   */
  async function fromIndexer(res: Resolution, beforeSec: number, limit: number): Promise<Read | null> {
    if (!deps.viaServer || o.source === 'aretia') return null;
    const unknownKey = `${o.chain}|${o.pool}`;
    if ((indexerUnknown.get(unknownKey) ?? 0) > now()) return null;
    const q = new URLSearchParams({ chain: o.chain, pool: o.pool, tf: res.tf, agg: String(res.aggregate), before: String(Math.floor(beforeSec)), limit: String(limit), token: side, currency, source: 'aretia' });
    try {
      const response = await fetchImpl(`${deps.viaServer}?${q}`, { headers: { accept: 'application/json' } });
      if (response.status === 404) {
        indexerUnknown.set(unknownKey, now() + INDEXER_UNKNOWN_MS);
        // The index does not follow this pool: ask it to, so this chart (kept current by the index while it is open) gets Aretia's
        // own candles from now on instead of depending on an outside service.
        if (deps.trackUnknown !== false) trackMarket({ chain: o.chain, pool: o.pool, indexed: undefined, ...(o.target ? { address: o.target } : {}) }, fetchImpl);
        return null;
      }
      if (!response.ok) return null;
      const json: unknown = await response.json();
      const bars = parseBars(json);
      if (bars.length > 0) return { bars, meta: metaFromBody(json, 'aretia-index') };
      // No dollar candles (the index has no dollar price for the pool's other token yet): the candles in that token are better than an
      // empty chart, labelled with the unit so nobody reads them as dollars.
      if (currency !== 'usd') {
        indexEmpty.add(windowKey(res, beforeSec));
        return null;
      }
      q.set('currency', 'token');
      const inQuote = await fetchImpl(`${deps.viaServer}?${q}`, { headers: { accept: 'application/json' } });
      if (!inQuote.ok) return null;
      const body: unknown = await inQuote.json();
      const quoteBars = parseBars(body);
      const unit = (body as { quoteSymbol?: unknown } | null)?.quoteSymbol;
      const sym = typeof unit === 'string' && unit ? unit : 'the paired token';
      if (quoteBars.length === 0) indexEmpty.add(windowKey(res, beforeSec));
      return quoteBars.length > 0 ? { bars: quoteBars, meta: { source: 'aretia-index', badge: `Price in ${sym}`, note: `Aretia's index has no dollar price for this market yet, so the candles are priced in ${sym}.` } } : null;
    } catch {
      return null;
    }
  }

  /**
   * Candles from Aretia's own endpoint, which reads GeckoTerminal once for everyone and keeps the answer (and falls back to Aretia's own
   * index when GeckoTerminal has nothing or refuses), so a visitor's own allowance is not spent. Null on any failure (not deployed,
   * refused, unreadable) so the caller can go direct.
   */
  async function fromServer(res: Resolution, beforeSec: number, limit: number, outside = false, flips = 0, force = false): Promise<Read | null> {
    if (!deps.viaServer) return null;
    // `outside`: an indexed pool whose index has no candles asks the shared GeckoTerminal route, like any other pool.
    const own = o.source === 'aretia' && !outside;
    // Charts read Aretia's index only (owner 2026-12-21): the server's GeckoTerminal route is not asked on the site. Tests may still use it.
    if (!own && !deps.directBackup) return null;
    // A route that failed in the last minute is skipped, so each load does not wait on a refusal before going direct.
    const route = own ? `${CANDLES_ROUTE}-aretia` : CANDLES_ROUTE;
    if (!force && routeIsDown(route, now())) return null;
    const q = new URLSearchParams({ chain: o.chain, pool: o.pool, tf: res.tf, agg: String(res.aggregate), before: String(Math.floor(beforeSec)), limit: String(limit), token: own ? side : geckoSide, currency });
    if (own) q.set('source', 'aretia');
    try {
      const response = await fetchImpl(`${deps.viaServer}?${q}`, { headers: { accept: 'application/json' } });
      if (response.ok) {
        markRouteUp(route);
        const json: unknown = await response.json();
        // GeckoTerminal may order the pool's tokens the other way round from DexScreener: ask again for the side that holds the target.
        const want = own || flips > 0 ? geckoSide : sideFromMeta(json, o.target, geckoSide);
        if (want !== geckoSide) {
          geckoSide = want;
          return fromServer(res, beforeSec, limit, outside, flips + 1, force);
        }
        return { bars: parseBars(json), meta: metaFromBody(json, own ? 'aretia-index' : 'geckoterminal') };
      }
    } catch {
      // Treated like any other failure below.
    }
    markRouteDown(route, now());
    return null;
  }

  /**
   * One request for candles. When the visitor's allowance is used up the service refuses without the headers a browser
   * needs, so that shows up as a failed fetch rather than a 429; both are a short wait away from working, so history
   * loads (attempts > 1) try again before giving up.
   */
  async function candles(res: Resolution, requestedBefore: number, limit: number, attempts = 1, fresh = false): Promise<TvBar[]> {
    // Round the time up to a whole candle. Asks made a moment apart then share one answer (the symbol lookup and the chart's
    // first request, say), which matters because GeckoTerminal turns away a second request that follows the first closely.
    const beforeSec = Math.ceil(requestedBefore / res.seconds) * res.seconds;
    // An answer holding at least as many candles as asked for serves the newest of them, whatever limit it was fetched with.
    // The store is shared by every datafeed, so a read started when a token is opened (see `warm`) serves the chart that
    // opens a moment later, and a read still under way is joined rather than made twice.
    const key = `${o.chain}|${o.pool}|${side}|${currency}|${o.source ?? ''}|${res.tf}|${res.aggregate}|${beforeSec}`;
    const finish = (bars: TvBar[]): TvBar[] => {
      lastMeta = metaStore.get(key) ?? null;
      return bars;
    };
    if (!fresh) {
      const hit = store.get(key);
      if (hit && now() - hit.at < CACHE_MS && hit.limit >= limit) return finish(hit.bars.slice(-limit));
      const pending = inFlight.get(key);
      if (pending && pending.limit >= limit) return pending.promise.then((bars) => finish(bars.slice(-limit)));
    }
    const promise = loadCandles(res, beforeSec, limit, attempts, key).then(finish);
    const entry = { limit, promise };
    inFlight.set(key, entry);
    const forget = (): void => {
      if (inFlight.get(key) === entry) inFlight.delete(key);
    };
    promise.then(forget, forget);
    return promise;
  }

  /**
   * The last resort: candles built in the browser from the trades the Transactions table shows. Only for the newest window (the table
   * holds the last few hundred trades), only when every other source failed or had nothing, and said so on the chart. Null when the
   * trades cannot make candles (none, or none with a price in the unit asked for).
   */
  async function fromTrades(res: Resolution, beforeSec: number): Promise<Read | null> {
    // An indexed pool has one source; its trades table comes from the same index, so there is nothing separate to fall back to.
    if (deps.tradesFallback === false || o.source === 'aretia') return null;
    // Older windows than the newest one are not covered by recent trades.
    if (beforeSec < Math.floor(now() / 1000) - res.seconds) return null;
    try {
      const trades = await (deps.tradesImpl ?? fetchTrades)(o.chain, o.pool, side, fetchImpl, undefined, now);
      const bars = barsFromTrades(trades, res.seconds, currency).filter((b) => b.time < beforeSec * 1000);
      return bars.length > 0 ? { bars, meta: { source: 'trades', note: 'Built in your browser from the trades listed below, because the price services had no candles. Only the latest trades are covered.' } } : null;
    } catch {
      return null;
    }
  }

  /**
   * Reads candles from the sources in order, and when all of them fail or are empty, builds them from the trades. The sources: Aretia's own
   * endpoint is asked first (it shares one read among everyone), but it is often slower than going direct, and it can be refused outright.
   * So if it has not answered within `hedgeMs`, the page also reads GeckoTerminal directly and takes whichever good answer arrives first.
   */
  async function loadCandles(res: Resolution, beforeSec: number, limit: number, attempts: number, key: string): Promise<TvBar[]> {
    const keep = (read: Read): TvBar[] => {
      store.set(key, { at: now(), bars: read.bars, limit });
      metaStore.set(key, read.meta);
      return read.bars;
    };
    try {
      const read = await loadFromSources(res, beforeSec, limit, attempts);
      if (read.bars.length > 0) return keep(read);
      return keep((await fromTrades(res, beforeSec)) ?? read);
    } catch (e) {
      // A read for a chart that has been closed is dropped, not replaced by another.
      if (e instanceof CancelledRead) throw e;
      const last = await fromTrades(res, beforeSec);
      if (last) return keep(last);
      // The index did answer, with no trades: the market is empty rather than out of reach.
      if (indexEmpty.has(windowKey(res, beforeSec))) return [];
      throw e;
    }
  }

  /** Aretia's shared GeckoTerminal route, hedged with a direct read if it is slow or refuses. */
  async function usualSources(res: Resolution, beforeSec: number, limit: number, attempts: number): Promise<Read> {
    // On the site the browser never asks an outside price service itself (owner 2026-12-07): only Aretia's own route is read, and asked
    // once more below if it fails. Reading direct is left only where there is no such route (tests, tools).
    const direct = (): Promise<Read> => (deps.viaServer && !deps.directBackup ? Promise.reject(new Error('The chart could not be loaded right now. It will try again shortly.')) : readDirect(res, beforeSec, limit, attempts));
    const server = fromServer(res, beforeSec, limit, true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), hedgeMs);
    });
    const winner = await Promise.race([server, late]);
    clearTimeout(timer);
    try {
      if (winner !== 'late') return winner ?? (await direct());
      return await firstGood(server, direct());
    } catch (e) {
      if (e instanceof CancelledRead) throw e;
      // GeckoTerminal read directly is often refused by the browser (no CORS headers once its limit is hit), and Aretia's route
      // may have failed just once (a 502/503 from a busy moment). Before giving up, ask Aretia's route once more, even if it was
      // marked down a moment ago.
      await new Promise((r) => setTimeout(r, serverRetryMs));
      const again = await fromServer(res, beforeSec, limit, true, 0, true);
      if (again) return again;
      throw e;
    }
  }

  /**
   * The index often holds only the last minutes or hours of a pool (it keeps trades from when the pool was first followed). When its first
   * candle starts well after the window asked for, the older part comes from the usual source and the index's own candles follow it, so
   * the chart shows its full history instead of the last few candles. Candles in another unit (a "Price in WBNB" badge) are left alone.
   */
  async function withOlder(res: Resolution, beforeSec: number, limit: number, attempts: number, own: Read, usual?: Promise<Read>): Promise<Read> {
    if (deps.fillOlder === false) return own;
    const firstMs = own.bars[0]?.time;
    if (firstMs === undefined || own.meta.badge) return own;
    const windowStartMs = (beforeSec - limit * res.seconds) * 1000;
    if (firstMs <= windowStartMs + 2 * res.seconds * 1000) return own;
    let older: TvBar[] = [];
    try {
      older = (await (usual ?? usualSources(res, beforeSec, limit, attempts))).bars.filter((b) => b.time < firstMs);
    } catch (e) {
      if (e instanceof CancelledRead) throw e;
    }
    return older.length > 0 ? { bars: [...older, ...own.bars], meta: own.meta } : own;
  }

  async function loadFromSources(res: Resolution, beforeSec: number, limit: number, attempts: number): Promise<Read> {
    if (o.source === 'aretia') {
      // An indexed pool's source is Aretia's stored trades. Once the index has given this chart candles, nothing outside is asked
      // except for the time before the index's first candle.
      const own = await fromServer(res, beforeSec, limit);
      if (own !== null && own.bars.length > 0) {
        indexHadBars = true;
        return withOlder(res, beforeSec, limit, attempts, own);
      }
      if (indexHadBars) {
        if (own === null) throw new Error("Aretia's market index could not be reached.");
        return own;
      }
      // The index holds no candle for this pool (or could not be reached): read the usual outside sources instead.
      return usualSources(res, beforeSec, limit, attempts);
    }
    // Aretia's own index is asked first and given a short head start: a pool it follows needs no outside service at all. If it does not
    // follow the pool, has nothing for this window or is slow, the usual sources are read, and bars the index sends meanwhile still win.
    const indexed = fromIndexer(res, beforeSec, limit);
    let headStart: ReturnType<typeof setTimeout> | undefined;
    const tooSlow = new Promise<'late'>((resolve) => {
      headStart = setTimeout(() => resolve('late'), INDEXER_HEAD_START_MS);
    });
    const first = await Promise.race([indexed, tooSlow]);
    clearTimeout(headStart);
    if (first !== 'late' && first !== null) return withOlder(res, beforeSec, limit, attempts, first);
    // On the site there is no outside source to ask (charts read Aretia's index only), so the index's "no trades" is the answer.
    if (first !== 'late' && indexEmpty.has(windowKey(res, beforeSec)) && !deps.directBackup) return { bars: [], meta: { source: 'aretia-index' } };
    const usualRead = usualSources(res, beforeSec, limit, attempts);
    // Keeps an early failure of the usual read from being reported as unhandled while the index answers first.
    usualRead.catch(() => undefined);
    return new Promise<Read>((resolve, reject) => {
      indexed.then((read) => {
        if (read) resolve(withOlder(res, beforeSec, limit, attempts, read, usualRead));
      });
      usualRead.then(
        (read) => {
          // An empty answer is not final while the index may still have candles.
          if (read.bars.length > 0) resolve(read);
          else indexed.then((r) => resolve(r ?? read), () => resolve(read));
        },
        (e: unknown) => {
          // The usual sources failed: the index may still answer.
          indexed.then((read) => (read ? resolve(read) : reject(e)), () => reject(e));
        },
      );
    });
  }

  /** Reads GeckoTerminal itself: spaced out, retried a little, and read into bars. */
  async function readDirect(res: Resolution, beforeSec: number, limit: number, attempts: number, flips = 0): Promise<Read> {
    const q = new URLSearchParams({ aggregate: String(res.aggregate), before_timestamp: String(beforeSec), limit: String(limit), currency, token: geckoSide });
    const url = `${base}/networks/${network}/pools/${encodeURIComponent(o.pool)}/ohlcv/${res.tf}?${q}`;
    let response: Response | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        // Direct reads of GeckoTerminal are spaced out; a retry that came too soon after the last read would only be turned away too.
        response = await spaced(() => fetchImpl(url, { headers: { accept: 'application/json' } }), { priority: CHART_PRIORITY, ...(deps.cancelled ? { cancelled: deps.cancelled } : {}) });
      } catch (e) {
        // A read for a chart that has been closed is dropped, not retried.
        if (e instanceof CancelledRead) throw e;
        response = null;
      }
      const retryable = response === null || response.status === 429 || response.status >= 500;
      if (!retryable || attempt === attempts) break;
      await sleep(RETRY_BASE_MS * attempt);
    }
    if (response === null) throw new Error('The price service could not be reached.');
    if (response.status === 429) throw new Error('The price service is busy. Try again in a minute.');
    if (response.status === 404) return { bars: [], meta: { source: 'geckoterminal' } };
    if (!response.ok) throw new Error(`The price service answered ${response.status}.`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error('The price service returned something unreadable.');
    }
    const want = flips > 0 ? geckoSide : sideFromMeta(body, o.target, geckoSide);
    if (want !== geckoSide) {
      geckoSide = want;
      return readDirect(res, beforeSec, limit, attempts, flips + 1);
    }
    return { bars: parseBars(body), meta: { source: 'geckoterminal' } };
  }

  const info: TvSymbolInfo = {
    name: o.label,
    ticker: `${network}:${o.pool}`,
    description: o.label,
    type: 'crypto',
    session: '24x7',
    timezone: 'Etc/UTC',
    exchange,
    listed_exchange: exchange,
    format: 'price',
    minmov: 1,
    pricescale: priceScaleFor(o.priceHint),
    has_intraday: true,
    has_daily: true,
    has_weekly_and_monthly: false,
    supported_resolutions: SUPPORTED_RESOLUTIONS,
    volume_precision: 2,
    data_status: 'streaming',
  };

  /** The candles the chart opened with, for the "Recent" zoom. */
  let firstLoad: TvBar[] = [];

  return {
    opened() {
      if (firstLoad.length === 0) return null;
      // The candle width in ms: the smallest gap between two candles.
      let step = Infinity;
      for (let i = 1; i < firstLoad.length; i++) step = Math.min(step, firstLoad[i]!.time - firstLoad[i - 1]!.time);
      return { first: firstLoad[0]!.time, count: firstLoad.length, step: Number.isFinite(step) && step > 0 ? step : 0 };
    },
    zoomRange() {
      const recent = recentStart(firstLoad);
      if (recent === null || firstLoad.length === 0) return null;
      // `before` is the candle just ahead of the recent run: a zoom must start after it, or its old price comes back into view.
      const at = firstLoad.findIndex((b) => b.time === recent);
      return { recent, all: firstLoad[0]!.time, before: at > 0 ? firstLoad[at - 1]!.time : recent };
    },
    warm(resolution) {
      const res = RESOLUTIONS[resolution];
      if (!res) return;
      // The chart takes a moment to start before it asks for candles; reading them now overlaps the two. A failure here is
      // not the chart's failure: when it asks, it reads again.
      void candles(res, Math.floor(now() / 1000) + res.seconds, currency === 'token' ? MAX_PER_REQUEST : WARM_LIMIT, LOAD_ATTEMPTS).catch(() => undefined);
    },
    onReady(cb) {
      setTimeout(() => cb({ supported_resolutions: SUPPORTED_RESOLUTIONS, supports_marks: false, supports_timescale_marks: false, supports_time: false, exchanges: [], symbols_types: [] }), 0);
    },
    searchSymbols(_input, _exchange, _type, cb) {
      cb([]);
    },
    resolveSymbol(_name, onResolve) {
      if (currency === 'token') {
        // How many decimals the price scale needs depends on the size of the price in the other token, which is only known
        // once candles have been read. The full first page is read now and kept, so the chart's own first request is served
        // from it rather than made a moment later. If this fails, the default scale is used rather than failing the chart.
        candles(RESOLUTIONS['15']!, Math.floor(now() / 1000) + 900, MAX_PER_REQUEST, LOAD_ATTEMPTS)
          .then((bars) => {
            const last = bars[bars.length - 1];
            if (last) info.pricescale = priceScaleFor(last.close);
          })
          .catch(() => undefined)
          .then(() => onResolve(info));
        return;
      }
      setTimeout(() => onResolve(info), 0);
    },
    getBars(_info, resolution, params, onResult, onError) {
      const res = RESOLUTIONS[resolution];
      if (!res) return onError(`The ${resolution} interval is not available.`);
      const limit = Math.min(MAX_PER_REQUEST, Math.max(200, params.countBack ?? 300));
      // The chart pages back for older candles on its own. Once an answer has come back shorter than asked for, the pool's
      // history has run out, so there is nothing older to ask for (and no request spent finding that out).
      if (params.firstDataRequest) exhausted.delete(resolution);
      const oldest = exhausted.get(resolution);
      if (!params.firstDataRequest && oldest !== undefined && params.to * 1000 <= oldest) return onResult([], { noData: true });
      // The first request asks for the present, and the live candle is included; later ones page back from the oldest bar the chart has.
      const before = params.firstDataRequest ? params.to + res.seconds : params.to;
      candles(res, before, limit, LOAD_ATTEMPTS)
        .then((got) => {
          let bars = got;
          if (bars.length < limit) exhausted.set(resolution, bars[0]?.time ?? Number.POSITIVE_INFINITY);
          bars = joinBars(bars);
          const inRange = bars.filter((b) => (params.firstDataRequest ? b.time <= params.to * 1000 : b.time < params.to * 1000));
          // The newest candle is where live price readings start from.
          if (params.firstDataRequest && inRange.length > 0) newest.set(resolution, inRange[inRange.length - 1]!);
          if (params.firstDataRequest) firstLoad = inRange;
          if (params.firstDataRequest) {
            deps.onStatus?.(
              inRange.length > 0
                ? { kind: 'ok', ...(lastMeta ? { source: lastMeta.source, ...(lastMeta.note ? { note: lastMeta.note } : {}), ...(lastMeta.badge ? { badge: lastMeta.badge } : {}) } : {}), wideRange: hasWideRange(inRange) }
                : { kind: 'empty', message: 'There are no recorded trades for this market, so there is no chart to draw. It appears here after the next trade.' },
            );
          }
          onResult(inRange, { noData: inRange.length === 0 });
        })
        .catch((e: unknown) => {
          const message = e instanceof Error ? e.message : 'The chart data could not be loaded.';
          if (params.firstDataRequest && !(e instanceof CancelledRead)) {
            // The chart is told there is no data rather than that an error happened, which would leave red warning icons on it; the reason is
            // shown by the page in the chart's own area, and the whole chart is started again a few times.
            deps.onStatus?.({ kind: 'failed', message });
            deps.onLoadFailed?.(message);
            onResult([], { noData: true });
            return;
          }
          onError(message);
        });
    },
    subscribeBars(_info, resolution, onTick, uid) {
      const res = RESOLUTIONS[resolution];
      if (!res) return;
      clearInterval(timers.get(uid));
      clearInterval(priceTimers.get(uid));
      let latest = 0;
      /** The candle on screen now, and when its price last moved from a live reading. */
      let current: TvBar | null = newest.get(resolution) ?? null;
      let liveAt = 0;
      const push = (b: TvBar): void => {
        if (b.time < latest) return;
        latest = b.time;
        current = b;
        onTick(b);
      };
      const hidden = (): boolean => (typeof document !== 'undefined' && document.hidden) || (deps.visible ? !deps.visible() : false);

      // Every few seconds: the pool's price right now moves the last candle's close (and its high or low).
      const price = (): void => {
        // Candles priced in the other token (no dollar price yet) must not take a dollar price as their close.
        if (hidden() || lastMeta?.badge) return;
        fetchLivePrice()
          .then((p) => {
            if (p === null) return;
            const slot = Math.floor(now() / 1000 / res.seconds) * res.seconds * 1000;
            const bar = applyLivePrice(current, p, slot);
            if (!bar) return;
            liveAt = now();
            push(bar);
          })
          .catch(() => undefined);
      };
      // A pushed price (the live stream) moves the candle at once; the one-second poll below then stays quiet while the stream is delivering.
      let streamAt = 0;
      const onStreamPrice = (p: number): void => {
        if (hidden() || !(p > 0) || lastMeta?.badge) return;
        const slot = Math.floor(now() / 1000 / res.seconds) * res.seconds * 1000;
        const bar = applyLivePrice(current, p, slot);
        // A price the candle takes (even an unchanged one) shows the source is delivering, so the slower poll stays quiet.
        if (!bar) return;
        streamAt = now();
        liveAt = streamAt;
        push(bar);
      };
      streamStops.get(uid)?.();
      // The source gets the side of the pool the chart shows: it prices the charted token itself, so it serves either side.
      if (deps.liveSource && currency === 'usd') streamStops.set(uid, deps.liveSource(onStreamPrice, side));
      if (livePriceMs > 0) priceTimers.set(uid, setInterval(() => (now() - streamAt < STREAM_QUIET_MS ? undefined : price()), livePriceMs));

      // Every so often: the real candles, which carry the volume and correct anything the live readings missed.
      const tick = (): void => {
        if (hidden()) return;
        // Skip what is stored so a live poll sees fresh data.
        candles(res, Math.floor(now() / 1000) + res.seconds, 2, 1, true)
          .then((bars) => {
            // A market that had no candles when the chart opened (minutes old) gets its first ones here: the chart is told, so it drops its message.
            if (bars.length > 0 && !newest.has(resolution)) {
              newest.set(resolution, bars[bars.length - 1]!);
              deps.onStatus?.({ kind: 'ok', ...(lastMeta ? { source: lastMeta.source, ...(lastMeta.note ? { note: lastMeta.note } : {}), ...(lastMeta.badge ? { badge: lastMeta.badge } : {}) } : {}), wideRange: hasWideRange(bars) });
            }
            for (const b of bars) {
              // A candle the live price has just moved keeps that price until the candle data catches up.
              if (current && b.time === current.time && now() - liveAt < LIVE_PRICE_TRUST_MS) {
                push({ ...b, close: current.close, high: Math.max(b.high, current.high), low: Math.min(b.low, current.low) });
              } else push(b);
            }
          })
          .catch(() => undefined);
      };
      // An index-served pool's candles are cheap to re-read (the server keeps them for five seconds), so they are read faster than GeckoTerminal's.
      timers.set(uid, setInterval(tick, deps.pollMs ?? (o.source === 'aretia' || indexHadBars ? INDEX_POLL_MS : pollMs)));
    },
    unsubscribeBars(uid) {
      clearInterval(timers.get(uid));
      timers.delete(uid);
      clearInterval(priceTimers.get(uid));
      priceTimers.delete(uid);
      streamStops.get(uid)?.();
      streamStops.delete(uid);
    },
  };
}
