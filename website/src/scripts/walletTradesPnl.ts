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
  /** Dollars paid per token, across the buys that had a dollar figure; null when none had. */
  avgEntry: number | null;
  /** When each buy happened, in seconds. */
  buys: number[];
}

/** Ignore dust left after a full sell. */
const DUST_USD = 0.01;

export function positions(rows: readonly TradeRow[], held: ReadonlyMap<string, HeldNow>): Position[] {
  const by = new Map<string, { symbol: string; cost: number; sold: number; priced: boolean; bought: boolean; last: number | null; got: number; buys: number[] }>();
  for (const r of rows) {
    if (!r.ok || !r.token || (r.kind !== 'bought' && r.kind !== 'sold')) continue;
    const p = by.get(r.token.mint) ?? { symbol: r.token.symbol, cost: 0, sold: 0, priced: true, bought: false, last: null, got: 0, buys: [] };
    if (r.kind === 'bought') {
      p.bought = true;
      if (r.time != null) p.buys.push(r.time);
    }
    const v = r.price.valueUsd;
    if (v == null || !Number.isFinite(v)) p.priced = false;
    else if (r.kind === 'bought') {
      p.cost += v;
      p.got += r.token.amount;
    }
    else p.sold += v;
    if (r.time != null && (p.last == null || r.time > p.last)) p.last = r.time;
    by.set(r.token.mint, p);
  }
  const out: Position[] = [];
  for (const [mint, p] of by) {
    if (!p.bought) continue; // sold only: bought elsewhere, or before the history we read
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
      avgEntry: p.got > 0 && p.cost > 0 ? p.cost / p.got : null,
      buys: p.buys.sort((a, b) => a - b),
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

/** A swap made through Aretia on BNB, Ethereum or Polygon, as this device (or a signed-in account) recorded it. */
export interface EvmSwap {
  id: string;
  at: number;
  chain: string;
  status: string;
  fromSymbol: string;
  toSymbol: string;
  amountIn: string;
  expectedOut: string;
  fromAddress?: string;
  toAddress?: string;
}

const STABLE = /^(usdc|usdt|dai|busd|fdusd|usd1|usdc\.e|usdt0|pyusd)$/i;
const NATIVE = /^0x(e{40}|0{40})$/i;

/** The key a held token has in the balances list: `${chain}:native` for the coin itself, else `${chain}:${contract}` in lower case. */
export const evmKey = (chain: string, address: string): string => (NATIVE.test(address) ? `${chain}:native` : `${chain}:${address.toLowerCase()}`);

/**
 * Turns Aretia swaps into buys and sells. Paying with a dollar coin is a buy at that many dollars; getting a dollar coin is a sell. Between two other
 * tokens there is no dollar figure: the token got is a buy and the token given a sell, without a value. The amount out is the quoted one.
 */
export function evmTradeRows(swaps: readonly EvmSwap[]): TradeRow[] {
  return swapTradeRows(swaps.filter((s) => s.chain !== 'solana'));
}

/** The same for swaps on any chain. Solana tokens are keyed by their mint, as in the Solana balances list. Swaps whose transaction is in `skip` are left out. */
export function swapTradeRows(swaps: readonly (EvmSwap & { txId?: string | null })[], skip: ReadonlySet<string> = new Set()): TradeRow[] {
  const key = (chain: string, address: string): string => (chain === 'solana' ? address : evmKey(chain, address));
  const out: TradeRow[] = [];
  for (const s of swaps) {
    if (s.status !== 'confirmed' || !s.fromAddress || !s.toAddress || (s.txId && skip.has(s.txId))) continue;
    const inAmt = Number(s.amountIn);
    const outAmt = Number(s.expectedOut);
    if (!(inAmt > 0) || !(outAmt > 0)) continue;
    const base = { time: Math.floor(s.at / 1000), ok: true, read: true, quote: null, gained: [], spent: [] };
    const fromStable = STABLE.test(s.fromSymbol);
    const toStable = STABLE.test(s.toSymbol);
    if (!toStable) {
      const v = fromStable ? inAmt : null;
      out.push({ ...base, signature: `${s.id}:b`, kind: 'bought', token: { mint: key(s.chain, s.toAddress), symbol: s.toSymbol, amount: outAmt }, price: { usd: v == null ? null : v / outAmt, inQuote: null, valueUsd: v } });
    }
    if (!fromStable) {
      const v = toStable ? outAmt : null;
      out.push({ ...base, signature: `${s.id}:s`, kind: 'sold', token: { mint: key(s.chain, s.fromAddress), symbol: s.fromSymbol, amount: inAmt }, price: { usd: v == null ? null : v / inAmt, inQuote: null, valueUsd: v } });
    }
  }
  return out;
}

/** One buy or sell on the Trades page's history: how much, what it was worth then, and for a buy what that amount is worth now. */
export interface HistoryItem {
  id: string;
  kind: 'bought' | 'sold';
  mint: string;
  symbol: string;
  amount: number;
  time: number | null;
  /** Dollars paid (buy) or received (sell); null when the trade had no dollar figure. */
  valueUsd: number | null;
  /** A buy only: the same amount at today's price. */
  valueNow: number | null;
  change: number | null;
  changePct: number | null;
}

/** Every buy and sell, newest first (owner 2026-12-23: show each amount bought or sold and its change in value). Pure. */
export function tradeHistory(rows: readonly TradeRow[], held: ReadonlyMap<string, HeldNow>, limit = 60): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (const r of rows) {
    if (!r.ok || !r.token || (r.kind !== 'bought' && r.kind !== 'sold')) continue;
    const v = r.price.valueUsd;
    const valueUsd = v != null && Number.isFinite(v) ? v : null;
    const price = held.get(r.token.mint)?.price ?? null;
    const valueNow = r.kind === 'bought' && price != null ? r.token.amount * price : null;
    const change = valueNow != null && valueUsd != null ? valueNow - valueUsd : null;
    out.push({
      id: r.signature,
      kind: r.kind,
      mint: r.token.mint,
      symbol: r.token.symbol,
      amount: r.token.amount,
      time: r.time,
      valueUsd,
      valueNow,
      change,
      changePct: change != null && valueUsd ? (change / valueUsd) * 100 : null,
    });
  }
  return out.sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, limit);
}
