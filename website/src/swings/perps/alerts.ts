/**
 * Perps phase 5: what is worth telling someone about their Hyperliquid account, worked out from two readings of it. Orders that filled since
 * the last reading (an entry, a take-profit or stop-loss that triggered, a close), and positions whose price has come close to their
 * liquidation price. Pure: the caller keeps the state between readings and delivers the alerts.
 */
import type { PerpAccount, PerpFill, PerpPosition } from './hyperliquid.js';

/** Warn when the price is within this fraction of the liquidation price. */
export const DANGER_DISTANCE = 0.05;
/** A warned position is warned again only after it has moved back beyond this distance first. */
export const REARM_DISTANCE = 0.08;
/** At most this many fill alerts from one reading; a burst is summed up in the first one. */
export const MAX_FILL_ALERTS = 4;

export interface PerpAlertState {
  /** Time of the newest fill already told about, in milliseconds. */
  lastFill: number;
  /** Positions ("BTC:long") already warned about being near liquidation. */
  warned: string[];
}

export interface PerpAlert {
  title: string;
  detail: string;
  tone: 'up' | 'down' | 'info';
  coin: string;
}

const money = (n: number): string => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const price = (n: number): string => `$${n.toLocaleString('en-US', { maximumSignificantDigits: 6 })}`;
const size = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

/** The price a position is marked at: the live mid when known, else its value over its size. Pure. */
export function markOf(p: PerpPosition, mids: Readonly<Record<string, number>> = {}): number | null {
  const m = mids[p.coin];
  if (m && m > 0) return m;
  const abs = Math.abs(p.size);
  return abs > 0 && p.positionValue > 0 ? p.positionValue / abs : null;
}

/** How far the price is from liquidation, as a fraction of the price; null when there is no liquidation price. Pure. */
export function liquidationDistance(p: PerpPosition, mids: Readonly<Record<string, number>> = {}): number | null {
  const mark = markOf(p, mids);
  if (mark === null || p.liquidationPx === null || p.liquidationPx <= 0) return null;
  return Math.abs(mark - p.liquidationPx) / mark;
}

interface FillGroup {
  coin: string;
  dir: string;
  size: number;
  px: number;
  pnl: number;
  time: number;
}

/** Fills of one order are often many pieces: these are summed by coin and direction, oldest first. Pure. */
function grouped(fills: readonly PerpFill[]): FillGroup[] {
  const by = new Map<string, { coin: string; dir: string; size: number; notional: number; pnl: number; time: number }>();
  for (const f of fills) {
    const k = `${f.coin}|${f.dir}`;
    const g = by.get(k) ?? { coin: f.coin, dir: f.dir, size: 0, notional: 0, pnl: 0, time: 0 };
    g.size += f.size;
    g.notional += f.size * f.px;
    g.pnl += f.closedPnl - f.fee;
    g.time = Math.max(g.time, f.time);
    by.set(k, g);
  }
  return [...by.values()]
    .sort((a, b) => a.time - b.time)
    .map((g) => ({ coin: g.coin, dir: g.dir, size: g.size, px: g.size > 0 ? g.notional / g.size : 0, pnl: g.pnl, time: g.time }));
}

/**
 * The alerts between the last reading and this one, and the state to keep for the next. With no earlier state, fills already made are
 * taken as known (nobody wants their whole history announced), but a position near liquidation is still warned about. Pure.
 */
export function perpAlerts(
  prev: PerpAlertState | null,
  account: PerpAccount,
  fills: readonly PerpFill[],
  mids: Readonly<Record<string, number>> = {},
): { alerts: PerpAlert[]; state: PerpAlertState } {
  const newest = fills.reduce((m, f) => Math.max(m, f.time), prev?.lastFill ?? 0);
  const alerts: PerpAlert[] = [];

  if (prev) {
    const fresh = grouped(fills.filter((f) => f.time > prev.lastFill));
    const shown = fresh.length > MAX_FILL_ALERTS ? fresh.slice(-(MAX_FILL_ALERTS - 1)) : fresh;
    if (shown.length < fresh.length) alerts.push({ title: `${fresh.length - shown.length} more orders filled`, detail: 'See History on the Perps page.', tone: 'info', coin: '' });
    for (const g of shown) {
      const closing = /close|liquidat|>/i.test(g.dir);
      const pnl = closing ? ` · ${g.pnl >= 0 ? 'profit +' : 'loss −'}${money(g.pnl)}` : '';
      alerts.push({
        title: `${g.coin}: ${g.dir || 'Order'} filled`,
        detail: `${size(g.size)} at ${price(g.px)}${pnl}`,
        tone: closing ? (g.pnl >= 0 ? 'up' : 'down') : 'info',
        coin: g.coin,
      });
    }
  }

  const warned = new Set(prev?.warned ?? []);
  const open = new Set<string>();
  for (const p of account.positions) {
    const key = `${p.coin}:${p.side}`;
    open.add(key);
    const d = liquidationDistance(p, mids);
    if (d === null) continue;
    if (d < DANGER_DISTANCE && !warned.has(key)) {
      warned.add(key);
      alerts.push({
        title: `${p.coin} ${p.side} is near liquidation`,
        detail: `Price ${price(markOf(p, mids)!)}, liquidation at ${price(p.liquidationPx!)} (${(d * 100).toFixed(1)}% away). Add margin or make the position smaller.`,
        tone: 'down',
        coin: p.coin,
      });
    } else if (d > REARM_DISTANCE) warned.delete(key);
  }
  for (const k of [...warned]) if (!open.has(k)) warned.delete(k);

  return { alerts, state: { lastFill: newest, warned: [...warned] } };
}
