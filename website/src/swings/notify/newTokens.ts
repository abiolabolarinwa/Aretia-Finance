/**
 * "New token" phone alerts for phones that chose nothing themselves: now and then, one token that has just opened with real liquidity.
 * Pure; the I/O is in api/_swingsMarketAlerts.ts. Limits, so it never becomes noise: one per phone every NEW_TOKEN_GAP_MS, each token
 * once, at least NEW_TOKEN_MIN_LIQ in its pool, and only a token first seen lately (an old token's extra pool is not a new token).
 */
import { CHAINS } from '../core/types.js';
import { compactUsd } from '../market/types.js';
import type { IndexPool } from './market.js';
import { messageSymbol, type PlannedMessage } from './plan.js';

export const NEW_TOKEN_GAP_MS = 4 * 3_600_000;
export const NEW_TOKEN_MIN_LIQ = 50_000;
/** How long ago the index may have first seen the token for it to count as new. */
export const NEW_TOKEN_SEEN_MS = 2 * 3_600_000;

export interface NewTokenRow {
  pool: IndexPool;
  /** ms, when the index first saw the token in any pool. */
  firstSeenAt: number | null;
}

export const newTokenKey = (chain: string, token: string): string => `new:${chain}:${token}`;

/** The new token to tell this phone about now, or null. `sent` holds the keys it was already sent; `lastAt` its latest one. */
export function pickNewToken(rows: readonly NewTokenRow[], sent: ReadonlySet<string>, lastAt: number | null, now: number): { key: string; message: PlannedMessage } | null {
  if (lastAt !== null && now - lastAt < NEW_TOKEN_GAP_MS) return null;
  const fresh = rows
    .filter((r) => r.pool.symbol.trim() !== '' && (r.pool.liquidityUsd ?? 0) >= NEW_TOKEN_MIN_LIQ)
    .filter((r) => r.firstSeenAt !== null && now - r.firstSeenAt <= NEW_TOKEN_SEEN_MS)
    .sort((a, b) => (b.pool.liquidityUsd ?? 0) - (a.pool.liquidityUsd ?? 0));
  for (const { pool } of fresh) {
    const key = newTokenKey(pool.chain, pool.base);
    if (sent.has(key)) continue;
    const min = Math.max(1, Math.round((now - pool.createdAt) / 60_000));
    return {
      key,
      message: { kind: 'launch', title: `New token: ${messageSymbol(pool.symbol)}`, body: `Opened ${min} min ago on ${CHAINS[pool.chain].name} with ${compactUsd(pool.liquidityUsd ?? 0)} liquidity. Tap to see the chart.`, url: `/wallet/${pool.chain}/${pool.base}` },
    };
  }
  return null;
}
