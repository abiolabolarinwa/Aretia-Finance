/**
 * Perps in the Activity page: a Hyperliquid account's fills as one row per order (Hyperliquid splits an order into many fills, which share
 * one transaction hash), newest first, with the profit or loss of a close after fees. Pure.
 */
import type { PerpFill } from './hyperliquid.js';

export interface PerpActivityRow {
  coin: string;
  /** Hyperliquid's own words: "Open Long", "Close Short", "Liquidated Isolated Long" and so on. */
  dir: string;
  size: number;
  /** Average price over the order's fills. */
  px: number;
  fee: number;
  /** For a close: the profit or loss, after fees. Null for an opening. */
  pnl: number | null;
  /** Milliseconds. */
  time: number;
  hash: string;
}

/** Whether an order closed a position (in full, by liquidation, or by flipping it: "Short > Long"), so it has a profit or loss. */
export const isClosing = (dir: string): boolean => /close|liquidat|>/i.test(dir);

/** Fills summed per order (hash, coin and direction), newest first, at most `limit` rows. Pure. */
export function perpActivity(fills: readonly PerpFill[], limit = 60): PerpActivityRow[] {
  const by = new Map<string, { coin: string; dir: string; size: number; notional: number; fee: number; closed: number; time: number; hash: string }>();
  for (const f of fills) {
    // A fill without a hash stands on its own.
    const k = f.hash && !/^0x0*$/.test(f.hash) ? `${f.hash}|${f.coin}|${f.dir}` : `${f.time}|${f.coin}|${f.dir}|${by.size}`;
    const g = by.get(k) ?? { coin: f.coin, dir: f.dir, size: 0, notional: 0, fee: 0, closed: 0, time: 0, hash: f.hash };
    g.size += f.size;
    g.notional += f.size * f.px;
    g.fee += f.fee;
    g.closed += f.closedPnl;
    g.time = Math.max(g.time, f.time);
    by.set(k, g);
  }
  return [...by.values()]
    .sort((a, b) => b.time - a.time)
    .slice(0, limit)
    .map((g) => ({ coin: g.coin, dir: g.dir || 'Trade', size: g.size, px: g.size > 0 ? g.notional / g.size : 0, fee: g.fee, pnl: isClosing(g.dir) ? g.closed - g.fee : null, time: g.time, hash: g.hash }));
}

/** Realised profit or loss after fees over the rows, and how many were closes. Pure. */
export function perpActivityTotal(rows: readonly PerpActivityRow[]): { pnl: number; closes: number } {
  let pnl = 0;
  let closes = 0;
  for (const r of rows) {
    if (r.pnl === null) {
      pnl -= r.fee;
      continue;
    }
    pnl += r.pnl;
    closes++;
  }
  return { pnl, closes };
}
