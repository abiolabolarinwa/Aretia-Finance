/**
 * Loud liquidation warnings (owner 2026-12-16): a position whose price comes within 1% of its liquidation price is warned about once, and
 * again within 0.5%. Each level fires once per position; both are re-armed when the price moves back beyond 2% or the position changes
 * (a different side or size is a different position). Pure: the caller keeps the state and shows the pop-ups.
 */
import type { PerpPosition } from './hyperliquid.js';
import { liquidationDistance, markOf } from './alerts.js';

/** The two levels, as fractions of the price: first 1%, then 0.5%. */
export const LIQ_LEVELS = [0.01, 0.005] as const;
/** Both levels are armed again once the price is this far from liquidation. */
export const LIQ_REARM = 0.02;

/** Per position key: how many levels have fired (1 or 2). */
export type LiqWarnState = Record<string, number>;

export interface LiqWarning {
  coin: string;
  side: 'long' | 'short';
  /** 1 for the 1% warning, 2 for the 0.5% one. */
  level: 1 | 2;
  distance: number;
  mark: number;
  liquidationPx: number;
  title: string;
  detail: string;
}

/** A position's identity: market, side and size, so adding to it, reducing it or flipping it re-arms the warnings. */
export const positionKey = (p: Pick<PerpPosition, 'coin' | 'side' | 'size'>): string => `${p.coin}:${p.side}:${Math.abs(p.size).toPrecision(8)}`;

const price = (n: number): string => `$${n.toLocaleString('en-US', { maximumSignificantDigits: 6 })}`;

export function liqWarnings(prev: LiqWarnState, positions: readonly PerpPosition[], mids: Readonly<Record<string, number>>, levels: readonly [number, number] = LIQ_LEVELS, rearm = LIQ_REARM): { warnings: LiqWarning[]; state: LiqWarnState } {
  const state: LiqWarnState = {};
  const warnings: LiqWarning[] = [];
  for (const p of positions) {
    const key = positionKey(p);
    let fired = prev[key] ?? 0;
    const d = liquidationDistance(p, mids);
    const mark = markOf(p, mids);
    if (d === null || mark === null || p.liquidationPx === null) {
      if (fired) state[key] = fired;
      continue;
    }
    if (d > rearm) fired = 0;
    // The deepest level reached; a jump straight past 1% to under 0.5% gives one warning, the 0.5% one.
    const reached = d <= levels[1] ? 2 : d <= levels[0] ? 1 : 0;
    if (reached > fired) {
      fired = reached;
      const level = reached as 1 | 2;
      warnings.push({
        coin: p.coin,
        side: p.side,
        level,
        distance: d,
        mark,
        liquidationPx: p.liquidationPx,
        title: `${p.coin} ${p.side} is ${level === 2 ? 'about to be liquidated' : 'close to liquidation'}`,
        detail: `Price ${price(mark)} is ${(d * 100).toFixed(2)}% from your liquidation price ${price(p.liquidationPx)}. Add margin or add to the position, or close it now.`,
      });
    }
    if (fired) state[key] = fired;
  }
  return { warnings, state };
}
