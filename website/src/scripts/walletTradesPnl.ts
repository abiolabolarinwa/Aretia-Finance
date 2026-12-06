import type { TradeRow } from './walletTrades';

/**
 * The Trades page: one line per token this wallet bought, with what it cost, what it is worth now and the profit or loss.
 *
 * Worked out from the wallet's own buys and sells (walletTrades.ts) and its balances now:
 *   cost      = dollars paid on every buy
 *   sold      = dollars got back on every sell
 *   now       = tokens still held x today's price
 *   profit    = now + sold - cost, and as a share of cost.
 * A trade with no dollar figure (two other tokens swapped) is left out of the dollar sums, so such a token shows no profit.
 */

export interface HeldNow {
  amount: number;
  price: number | null;
  icon: string | null;
  symbol: string;
  name: string;
}

export interface Position {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  /** Still held (open) or all sold (closed). */
  open: boolean;
  amount: number;
  /** What one token costs now, in dollars. */
  price: number | null;
  cost: number;
  sold: number;
  valueNow: number | null;
  pnl: number | null;
  pnlPct: number | null;
  lastTime: number | null;
}

/** Ignore dust left after a full sell. */
const DUST_USD = 0.01;

export function positions(rows: readonly TradeRow[], held: ReadonlyMap<string, HeldNow>): Position[] {
  const by = new Map<string, { symbol: string; cost: number; sold: number; priced: boolean; last: number | null }>();
  for (const r of rows) {
    if (!r.ok || !r.token || (r.kind !== 'bought' && r.kind !== 'sold')) continue;
    const p = by.get(r.token.mint) ?? { symbol: r.token.symbol, cost: 0, sold: 0, priced: true, last: null };
    const v = r.price.valueUsd;
    if (v == null || !Number.isFinite(v)) p.priced = false;
    else if (r.kind === 'bought') p.cost += v;
    else p.sold += v;
    if (r.time != null && (p.last == null || r.time > p.last)) p.last = r.time;
    by.set(r.token.mint, p);
  }
  const out: Position[] = [];
  for (const [mint, p] of by) {
    if (p.cost <= 0 && p.priced) continue; // sold only: bought elsewhere before the history we read
    const h = held.get(mint);
    const amount = h?.amount ?? 0;
    const price = h?.price ?? null;
    const valueNow = amount > 0 ? (price != null ? amount * price : null) : 0;
    const open = amount > 0 && (valueNow == null || valueNow >= DUST_USD);
    const pnl = p.priced && p.cost > 0 && valueNow != null ? valueNow + p.sold - p.cost : null;
    out.push({
      mint,
      symbol: h?.symbol || p.symbol,
      name: h?.name || p.symbol,
      icon: h?.icon ?? null,
      open,
      amount,
      price,
      cost: p.cost,
      sold: p.sold,
      valueNow,
      pnl,
      pnlPct: pnl != null ? (pnl / p.cost) * 100 : null,
      lastTime: p.last,
    });
  }
  // Open first, then the latest traded.
  return out.sort((a, b) => Number(b.open) - Number(a.open) || (b.lastTime ?? 0) - (a.lastTime ?? 0));
}

export function totals(list: readonly Position[]): { pnl: number; cost: number } {
  let pnl = 0;
  let cost = 0;
  for (const p of list) if (p.pnl != null) { pnl += p.pnl; cost += p.cost; }
  return { pnl, cost };
}
