/**
 * Perps phase 3: the arithmetic of an order, before anything is signed. Hyperliquid's rules for prices and sizes, the order as Hyperliquid
 * takes it, take-profit and stop-loss orders, the liquidation price an order would have, and the fees. Pure, so every rule is tested on its
 * own; walletPerpsTrade.ts signs and sends only what these functions build.
 */

/** Hyperliquid refuses an order worth less than this, in US dollars. */
export const MIN_ORDER_USD = 10;
/** How far past the mid price a market order may fill (it is sent as an immediate-or-cancel limit at this distance). */
export const MARKET_SLIPPAGE = 0.01;
/** A take-profit or stop-loss fills as a market order within this distance of its trigger. */
export const TRIGGER_SLIPPAGE = 0.1;
/** Hyperliquid's base trading fees on perps (the lowest-volume tier), as fractions of the trade. */
export const TAKER_FEE = 0.00045;
export const MAKER_FEE = 0.00015;
/** Builder fee caps on perps: 0.1% (the fee is given to Hyperliquid in tenths of a basis point: 100). */
export const MAX_BUILDER_FEE_PCT = 0.1;

/** A size cut down (never up) to the market's allowed decimals, as Hyperliquid wants it written. Pure. */
export function roundSize(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0';
  const f = 10 ** szDecimals;
  const v = Math.floor(size * f + 1e-9) / f;
  return trim(v.toFixed(szDecimals));
}

/**
 * A price as Hyperliquid takes it on perps: at most five significant figures and at most (6 - szDecimals) decimals; a whole number is
 * always allowed. Pure.
 */
export function roundPrice(px: number, szDecimals: number): string {
  if (!Number.isFinite(px) || px <= 0) return '0';
  if (Number.isInteger(px) && px >= 10_000) return String(px);
  const sig = Number(px.toPrecision(5));
  const maxDecimals = Math.max(0, 6 - szDecimals);
  return trim(sig.toFixed(maxDecimals));
}

function trim(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** The limit price a market order is sent with: the mid price moved by the slippage, against the buyer or seller. Pure. */
export function marketLimitPrice(mid: number, isBuy: boolean, szDecimals: number, slippage = MARKET_SLIPPAGE): string {
  return roundPrice(mid * (isBuy ? 1 + slippage : 1 - slippage), szDecimals);
}

export interface OrderWire {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t: { limit: { tif: 'Gtc' | 'Ioc' | 'Alo' } } | { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } };
}

export interface OrderIntent {
  asset: number;
  szDecimals: number;
  isBuy: boolean;
  /** Size in the coin. */
  size: number;
  kind: 'market' | 'limit';
  /** The limit price (limit orders), or the mid price the market order starts from. */
  price: number;
  reduceOnly?: boolean;
  takeProfit?: number | null;
  stopLoss?: number | null;
}

/** The orders Hyperliquid is sent for one intent: the entry, then a take-profit and a stop-loss tied to it if given. Pure. */
export function buildOrders(i: OrderIntent): { orders: OrderWire[]; grouping: 'na' | 'normalTpsl' } {
  const s = roundSize(i.size, i.szDecimals);
  const entry: OrderWire = {
    a: i.asset,
    b: i.isBuy,
    p: i.kind === 'market' ? marketLimitPrice(i.price, i.isBuy, i.szDecimals) : roundPrice(i.price, i.szDecimals),
    s,
    r: i.reduceOnly === true,
    t: { limit: { tif: i.kind === 'market' ? 'Ioc' : 'Gtc' } },
  };
  const orders: OrderWire[] = [entry];
  const exit = (px: number, tpsl: 'tp' | 'sl'): OrderWire => ({
    a: i.asset,
    // The exit trades the other way, only ever reducing the position.
    b: !i.isBuy,
    p: roundPrice(px * (!i.isBuy ? 1 + TRIGGER_SLIPPAGE : 1 - TRIGGER_SLIPPAGE), i.szDecimals),
    s,
    r: true,
    t: { trigger: { isMarket: true, triggerPx: roundPrice(px, i.szDecimals), tpsl } },
  });
  if (i.takeProfit) orders.push(exit(i.takeProfit, 'tp'));
  if (i.stopLoss) orders.push(exit(i.stopLoss, 'sl'));
  return { orders, grouping: orders.length > 1 ? 'normalTpsl' : 'na' };
}

/**
 * Take profit and stop loss for a position already open: trigger orders that close it at the market when the price is reached, reducing
 * only. `long` is the position's side. Pure.
 */
export function buildExits(i: { asset: number; szDecimals: number; long: boolean; size: number; takeProfit: number | null; stopLoss: number | null }): { orders: OrderWire[]; grouping: 'positionTpsl' } {
  const s = roundSize(i.size, i.szDecimals);
  const isBuy = !i.long;
  const exit = (px: number, tpsl: 'tp' | 'sl'): OrderWire => ({
    a: i.asset,
    b: isBuy,
    p: roundPrice(px * (isBuy ? 1 + TRIGGER_SLIPPAGE : 1 - TRIGGER_SLIPPAGE), i.szDecimals),
    s,
    r: true,
    t: { trigger: { isMarket: true, triggerPx: roundPrice(px, i.szDecimals), tpsl } },
  });
  const orders: OrderWire[] = [];
  if (i.takeProfit) orders.push(exit(i.takeProfit, 'tp'));
  if (i.stopLoss) orders.push(exit(i.stopLoss, 'sl'));
  return { orders, grouping: 'positionTpsl' };
}

/**
 * Where an isolated position would be liquidated, by Hyperliquid's published formula: the maintenance margin is half the initial margin at
 * the market's maximum leverage. `side` is +1 for a long, -1 for a short. Pure.
 */
export function liquidationPrice(o: { entry: number; size: number; leverage: number; maxLeverage: number; long: boolean }): number | null {
  if (o.entry <= 0 || o.size <= 0 || o.leverage <= 0 || o.maxLeverage <= 0) return null;
  const side = o.long ? 1 : -1;
  const notional = o.entry * o.size;
  const mm = 1 / (2 * o.maxLeverage);
  const marginAvailable = notional / o.leverage - notional * mm;
  const px = o.entry - (side * marginAvailable) / o.size / (1 - mm * side);
  return px > 0 ? px : null;
}

/** The fees of a trade worth `notional` dollars: Hyperliquid's and Aretia's builder fee (`builderPct`, in percent). Pure. */
export function fees(notional: number, builderPct: number, maker = false): { hyperliquid: number; aretia: number; total: number } {
  const hyperliquid = notional * (maker ? MAKER_FEE : TAKER_FEE);
  const aretia = notional * (builderPct / 100);
  return { hyperliquid, aretia, total: hyperliquid + aretia };
}

export interface Outcome {
  /** The exit price. */
  price: number;
  /** Profit (positive) or loss (negative) in dollars, after opening and closing fees. */
  pnl: number;
  /** The same as a share of the margin, in percent (the return on what was put in). */
  roePct: number;
  /** The position would be liquidated before reaching this price: the whole margin is lost. */
  liquidated: boolean;
}

/**
 * What closing a position at `price` would make or lose, after the fees to open (`openFee`) and to close (`feeRate` of the exit value).
 * Past the liquidation price the margin is gone and no more (an isolated position; a cross one draws on the rest of the account first,
 * which is why the ticket says "estimate" there). Pure.
 */
export function outcomeAt(o: { entry: number; size: number; margin: number; long: boolean; liq: number | null; openFee: number; feeRate: number }, price: number): Outcome {
  const side = o.long ? 1 : -1;
  const liquidated = o.liq !== null && (o.long ? price <= o.liq : price >= o.liq);
  const raw = side * (price - o.entry) * o.size - o.openFee - price * o.size * o.feeRate;
  const pnl = liquidated ? -o.margin : Math.max(raw, -o.margin);
  return { price, pnl, roePct: o.margin > 0 ? (pnl / o.margin) * 100 : 0, liquidated };
}

/** How far the price can move against the position before liquidation, in percent of the entry. Pure. */
export const moveToLiquidationPct = (entry: number, liq: number | null): number | null => (liq === null || entry <= 0 ? null : (Math.abs(liq - entry) / entry) * 100);

/** The largest "round" step (1, 2, 2.5 or 5 times a power of ten) not above `x`. Pure. */
export function niceStep(x: number): number {
  if (!(x > 0)) return 0;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const k of [5, 2.5, 2, 1]) if (k * p <= x) return k * p;
  return p;
}

/**
 * The price moves, in percent, worth showing for a position: round numbers chosen from how far away liquidation is, so a 2x and a 40x
 * position each get moves that matter to them (a small one, a larger one, both ways, and one big enough to hit liquidation). Pure.
 */
export function scenarioMoves(liqDistPct: number | null): number[] {
  const a = niceStep((liqDistPct ?? 20) * 0.8) || 1;
  const b = niceStep(a / 2) || a;
  // The worst case is the smallest round move that reaches liquidation.
  const worst = liqDistPct ? ceilStep(liqDistPct) : a * 2;
  return [-worst, -a, -b, b, a, a * 2];
}

/** The smallest "round" step (1, 2, 2.5 or 5 times a power of ten) not below `x`. Pure. */
export function ceilStep(x: number): number {
  if (!(x > 0)) return 0;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= x - 1e-12) return k * p;
  return 10 * p;
}

/** A builder fee in percent as Hyperliquid wants it on an order (tenths of a basis point: 0.08% is 80). Pure. */
export const builderFeeTenths = (pct: number): number => Math.round(pct * 1000);

export interface TicketCheck {
  ok: boolean;
  problem: string | null;
}

/** Whether an order may be sent, with the reason in plain words when not. Pure. */
export function checkTicket(o: { notional: number; margin: number; available: number | null; leverage: number; maxLeverage: number; size: number; szDecimals: number; capUsd?: number | null }): TicketCheck {
  const no = (problem: string): TicketCheck => ({ ok: false, problem });
  if (!(o.margin > 0)) return no('Enter an amount.');
  if (o.leverage < 1 || o.leverage > o.maxLeverage) return no(`Leverage must be between 1x and ${o.maxLeverage}x on this market.`);
  if (Number(roundSize(o.size, o.szDecimals)) <= 0) return no('The amount is too small for this market.');
  if (o.notional < MIN_ORDER_USD) return no(`Hyperliquid's smallest order is $${MIN_ORDER_USD} (amount x leverage).`);
  if (o.available !== null && o.margin > o.available) return no('Not enough available margin. Deposit USDC to your Hyperliquid account first.');
  if (o.capUsd != null && o.margin > o.capUsd) return no(`During the early access, margin per order is capped at $${o.capUsd}.`);
  return { ok: true, problem: null };
}
