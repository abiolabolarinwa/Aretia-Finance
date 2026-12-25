/**
 * The TradingView chart's data source for a Hyperliquid perp: history from the info API's candles, and the newest candle kept live from the
 * WebSocket. Prices are in US dollars (USDC), as Hyperliquid quotes every perp.
 */
import { priceScaleFor, type TvBar, type TvDatafeed, type TvSymbolInfo } from '../charts/tvDatafeed.js';
import { CANDLE_INTERVALS, type HlClient, type HlStream } from './hyperliquid.js';

/** At most this many candles are asked for in one read (Hyperliquid answers up to 5,000). */
export const MAX_CANDLES = 1500;

/** The newest 15m candles read before the chart asked for them (see warmPerpCandles), one per coin. */
const early = new Map<string, { at: number; to: number; promise: Promise<TvBar[]> }>();
const EARLY_MS = 20_000;

/**
 * Starts reading a market's newest 15m candles while the chart library is still starting, so the chart's first request is answered at once
 * (owner 2026-12-25). Safe to call often and to ignore: a failed read is forgotten and the chart reads again itself.
 */
export function warmPerpCandles(client: HlClient, coin: string, now: () => number = Date.now): void {
  const hit = early.get(coin);
  if (hit && now() - hit.at < EARLY_MS) return;
  const ms = CANDLE_INTERVALS['15']!.ms;
  const to = now() + ms;
  const promise = client.candles(coin, '15', to - MAX_CANDLES * ms, to).then((cs) => cs.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })));
  promise.catch(() => early.delete(coin));
  early.set(coin, { at: now(), to, promise });
  if (early.size > 20) early.delete(early.keys().next().value as string);
}

export function createPerpDatafeed(o: { coin: string; label: string; markPx: number; client: HlClient; stream: HlStream; onStatus?: (s: 'loading' | 'ready' | 'failed') => void }): TvDatafeed {
  const resolutions = Object.keys(CANDLE_INTERVALS);
  const live = new Map<string, () => void>();
  return {
    onReady: (cb) => setTimeout(() => cb({ supported_resolutions: resolutions, supports_marks: false, supports_timescale_marks: false, supports_time: true }), 0),
    searchSymbols: (_i, _e, _t, cb) => cb([]),
    resolveSymbol: (_name, onResolve) =>
      setTimeout(
        () =>
          onResolve({
            name: o.label,
            ticker: o.coin,
            description: o.label,
            type: 'crypto',
            session: '24x7',
            timezone: 'Etc/UTC',
            exchange: 'aretiafinance.com',
            listed_exchange: 'aretiafinance.com',
            format: 'price',
            minmov: 1,
            pricescale: priceScaleFor(o.markPx),
            has_intraday: true,
            has_daily: true,
            has_weekly_and_monthly: false,
            supported_resolutions: resolutions,
            volume_precision: 2,
            data_status: 'streaming',
          } satisfies TvSymbolInfo),
        0,
      ),
    getBars: (_info, resolution, params, onResult, onError) => {
      const iv = CANDLE_INTERVALS[resolution];
      if (!iv) return onError('unsupported resolution');
      const to = params.to * 1000;
      const want = Math.min(MAX_CANDLES, Math.max(params.countBack ?? 300, 50));
      const from = Math.min(params.from * 1000, to - want * iv.ms);
      if (params.firstDataRequest) o.onStatus?.('loading');
      const warm = params.firstDataRequest && resolution === '15' ? early.get(o.coin) : undefined;
      const fresh = warm && Date.now() - warm.at < EARLY_MS && warm.to >= to ? warm.promise.then((bs) => bs.filter((b) => b.time >= from)) : null;
      if (warm) early.delete(o.coin);
      (fresh ?? o.client.candles(o.coin, resolution, from, to))
        .then((candles) => {
          const bars: TvBar[] = candles.filter((c) => c.time < to).map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
          if (params.firstDataRequest) o.onStatus?.(bars.length > 0 ? 'ready' : 'failed');
          onResult(bars, { noData: bars.length === 0 });
        })
        .catch((e: unknown) => {
          if (params.firstDataRequest) o.onStatus?.('failed');
          onError(e instanceof Error ? e.message : 'candles unavailable');
        });
    },
    subscribeBars: (_info, resolution, onTick, uid) => {
      live.get(uid)?.();
      const ms = CANDLE_INTERVALS[resolution]?.ms ?? 60_000;
      // The newest candle follows two feeds: Hyperliquid's candles (exact, but sent only every second or so) and the live best bid/ask
      // (about ten times a second, the same price shown beside the logo), so the chart moves as fast as that price.
      let last: TvBar | null = null;
      const push = (b: TvBar): void => {
        last = b;
        onTick(b);
      };
      const stopCandle = o.stream.onCandle(o.coin, resolution, (c) => {
        const b: TvBar = { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume };
        if (last && last.time === b.time) {
          b.high = Math.max(b.high, last.high);
          b.low = Math.min(b.low, last.low);
        }
        if (last && b.time < last.time) return;
        push(b);
      });
      const stopPrice = o.stream.onPrice(o.coin, (px) => {
        if (!last || !(px > 0)) return;
        const now = Math.floor(Date.now() / ms) * ms;
        if (now > last.time) push({ time: now, open: last.close, high: Math.max(last.close, px), low: Math.min(last.close, px), close: px, volume: 0 });
        else push({ ...last, close: px, high: Math.max(last.high, px), low: Math.min(last.low, px) });
      });
      live.set(uid, () => {
        stopCandle();
        stopPrice();
      });
    },
    unsubscribeBars: (uid) => {
      live.get(uid)?.();
      live.delete(uid);
    },
  };
}
