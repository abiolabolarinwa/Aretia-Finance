/**
 * Trending-token phone alerts, like other trading apps send: "PEPE is trending +42%" with the token's picture on the right.
 * Pure: given the ranked list from Aretia's own index (GET /api/v1/pools/trending) and what a person was already sent, it
 * picks at most one token to tell them about. The I/O lives in api/_swingsMarketAlerts.ts.
 *
 * Limits, so it never becomes noise: one trending alert per person every TREND_GAP_MS, the same token at most once a day,
 * and only a token that has really moved (TREND_MIN_H1 in the hour, or TREND_MIN_H24 in the day) with a name and a picture.
 */
import { isMiChain } from '../mi/chains.js';
import { messageSymbol, notificationImage, type PlannedMessage } from './plan.js';

export const TREND_GAP_MS = 4 * 3_600_000;
export const TREND_MIN_H1 = 8;
export const TREND_MIN_H24 = 25;
/** How many of the top-ranked tokens are considered. */
export const TREND_TOP = 10;

export interface TrendRow {
  chain: string;
  base: { address: string; symbol: string; logo: string | null };
  changePct: { h1: number | null; h24: number | null };
}

export interface TrendPick {
  /** Remembered in notify_market_sent so the same token is not sent again that day. */
  key: string;
  message: PlannedMessage;
}

/** The rows of the trending answer that can be used, or [] when the answer is not what was expected. */
export function trendRows(body: unknown): TrendRow[] {
  const ranked = (body as { data?: { ranked?: unknown } } | null)?.data?.ranked;
  if (!Array.isArray(ranked)) return [];
  const out: TrendRow[] = [];
  for (const r of ranked.slice(0, TREND_TOP) as Record<string, unknown>[]) {
    const base = r?.base as Record<string, unknown> | undefined;
    const ch = r?.changePct as Record<string, unknown> | undefined;
    if (!isMiChain(r?.chain) || typeof base?.address !== 'string' || typeof base.symbol !== 'string') continue;
    const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    out.push({ chain: r.chain as string, base: { address: base.address, symbol: base.symbol, logo: typeof base.logo === 'string' ? base.logo : null }, changePct: { h1: n(ch?.h1), h24: n(ch?.h24) } });
  }
  return out;
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);
export const trendKey = (chain: string, token: string, now: number): string => `trend:${chain}:${token}:${dayOf(now)}`;
const pct = (n: number): string => `+${n.toFixed(n >= 100 ? 0 : 1)}%`;

/** The token to send this person now, or null. `sent` holds the keys they were already sent; `lastTrendAt` their latest trending alert. */
export function pickTrending(rows: readonly TrendRow[], sent: ReadonlySet<string>, lastTrendAt: number | null, now: number): TrendPick | null {
  if (lastTrendAt !== null && now - lastTrendAt < TREND_GAP_MS) return null;
  for (const r of rows) {
    const h1 = r.changePct.h1 ?? 0;
    const h24 = r.changePct.h24 ?? 0;
    const hour = h1 >= TREND_MIN_H1;
    if (!hour && h24 < TREND_MIN_H24) continue;
    const image = notificationImage(r.base.logo);
    const symbol = r.base.symbol.trim();
    if (!image || !symbol) continue;
    const key = trendKey(r.chain, r.base.address, now);
    if (sent.has(key)) continue;
    const sym = messageSymbol(symbol);
    return {
      key,
      message: { kind: 'trending', title: `${sym} is trending ${pct(hour ? h1 : h24)}`, body: `${hour ? 'In the last hour' : 'Today'}. Tap to see the chart.`, url: `/wallet/${r.chain}/${r.base.address}`, image },
    };
  }
  return null;
}
