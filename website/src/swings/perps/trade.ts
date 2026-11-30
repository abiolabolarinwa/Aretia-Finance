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
