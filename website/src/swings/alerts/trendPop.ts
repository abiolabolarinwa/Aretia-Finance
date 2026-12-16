/**
 * Trending-token pop-ups for everyone (no favourite needed): picks at most one token rising sharply on Aretia's own index, rate-limited so
 * it never nags. Pure: the caller fetches the list, keeps the state and shows the pop-up.
 */
import type { MarketRow } from '../market/types.js';

/** At most one pop-up in this long. */
export const TREND_MIN_GAP_MS = 5 * 60_000;
/** The same token is not shown again for this long. */
export const TREND_REPEAT_MS = 6 * 3_600_000;
export const TREND_MIN_LIQUIDITY = 10_000;
/** Rising by at least this much in the last hour, or twice this in a day. */
export const TREND_MIN_H1 = 8;
export const TREND_MIN_H24 = 20;

export interface TrendState {
  lastShown: number;
  /** Token key → when it was last shown. */
  seen: Record<string, number>;
}

export const tokenKey = (r: Pick<MarketRow, 'chain' | 'address'>): string => `${r.chain}:${r.address.toLowerCase()}`;
const STABLE = /^(W?USD[A-Z0-9]?|U?SDT|DAI|USDS|USDE|FDUSD|PYUSD|TUSD|EURC|EURT|GUSD|LUSD|FRAX|BUSD)$/i;

/** A row worth popping up: real price, enough liquidity, not a stablecoin, rising sharply. Pure. */
export function trendWorthy(r: MarketRow): boolean {
  if ((r.priceUsd ?? 0) < 1e-9 || (r.liquidityUsd ?? 0) < TREND_MIN_LIQUIDITY || STABLE.test(r.symbol)) return false;
  const h1 = r.change.h1 ?? 0;
  const h24 = r.change.h24 ?? 0;
  return (h1 >= TREND_MIN_H1 && h24 > 0) || h24 >= TREND_MIN_H24;
}

/** The token to show now, or null (too soon, or nothing new); and the state to keep. Pure. */
export function pickTrend(prev: TrendState | null, rows: readonly MarketRow[], now: number): { pick: MarketRow | null; state: TrendState } {
  const seen: Record<string, number> = {};
  for (const [k, t] of Object.entries(prev?.seen ?? {})) if (now - t < TREND_REPEAT_MS) seen[k] = t;
  const lastShown = prev?.lastShown ?? 0;
  if (prev && now - lastShown < TREND_MIN_GAP_MS) return { pick: null, state: { lastShown, seen } };
  const best = rows
    .filter((r) => trendWorthy(r) && !(tokenKey(r) in seen))
    .sort((a, b) => (b.change.h1 ?? 0) - (a.change.h1 ?? 0) || (b.change.h24 ?? 0) - (a.change.h24 ?? 0))[0];
  if (!best) return { pick: null, state: { lastShown, seen } };
  seen[tokenKey(best)] = now;
  return { pick: best, state: { lastShown: now, seen } };
}
