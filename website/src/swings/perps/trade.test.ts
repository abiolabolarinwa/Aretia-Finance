import { describe, expect, it } from 'vitest';
import { buildOrders, builderFeeTenths, ceilStep, checkTicket, fees, liquidationPrice, marketLimitPrice, moveToLiquidationPct, niceStep, outcomeAt, roundPrice, roundSize, scenarioMoves } from './trade';

describe('what a position could make or lose', () => {
  // $100 margin at 10x long from $100: 10 coins, $1,000 position.
  const base = { entry: 100, size: 10, margin: 100, long: true, liq: 90.5, openFee: 0, feeRate: 0 };

  it('makes and loses with the price, times the leverage', () => {
    expect(outcomeAt(base, 105).pnl).toBeCloseTo(50);
    expect(outcomeAt(base, 105).roePct).toBeCloseTo(50);
    expect(outcomeAt(base, 95).pnl).toBeCloseTo(-50);
    expect(outcomeAt({ ...base, long: false, liq: 109.5 }, 95).pnl).toBeCloseTo(50);
  });

  it('takes both fees off', () => {
    expect(outcomeAt({ ...base, openFee: 0.45, feeRate: 0.00045 }, 100).pnl).toBeCloseTo(-0.9);
  });

  it('never loses more than the margin, and says so past liquidation', () => {
    const o = outcomeAt(base, 80);
    expect(o.liquidated).toBe(true);
    expect(o.pnl).toBe(-100);
    expect(o.roePct).toBe(-100);
    expect(outcomeAt({ ...base, long: false, liq: 109.5 }, 120).liquidated).toBe(true);
  });

  it('measures the distance to liquidation', () => {
    expect(moveToLiquidationPct(100, 90.5)).toBeCloseTo(9.5);
    expect(moveToLiquidationPct(100, null)).toBeNull();
  });

  it('picks round moves that suit the leverage, the worst reaching liquidation', () => {
    expect(niceStep(7.6)).toBe(5);
    expect(ceilStep(9.5)).toBe(10);
    expect(ceilStep(2.3)).toBe(2.5);
    expect(scenarioMoves(9.5)).toEqual([-10, -5, -2.5, 2.5, 5, 10]);
    const high = scenarioMoves(2.2);
    expect(Math.abs(high[0]!)).toBeGreaterThanOrEqual(2.2);
    expect(high[4]).toBe(1);
  });
});

describe('Hyperliquid order rules', () => {
  it('cuts sizes down to the market decimals, never up', () => {
    expect(roundSize(0.123456, 5)).toBe('0.12345');
    expect(roundSize(1.999999, 2)).toBe('1.99');
    expect(roundSize(3, 0)).toBe('3');
    expect(roundSize(-1, 2)).toBe('0');
  });

  it('writes prices with at most five significant figures and 6 - szDecimals decimals', () => {
    expect(roundPrice(58392.5, 5)).toBe('58393');
    expect(roundPrice(1627.851, 4)).toBe('1627.9');
    expect(roundPrice(0.000123456, 0)).toBe('0.000123');
    expect(roundPrice(64.39051, 2)).toBe('64.391');
    expect(roundPrice(100000, 5)).toBe('100000');
  });

  it('sends a market order as a limit 1% past the mid price, against the trader', () => {
    expect(marketLimitPrice(100, true, 2)).toBe('101');
    expect(marketLimitPrice(100, false, 2)).toBe('99');
  });

  it('builds the entry and its take-profit and stop-loss, the exits reduce-only and the other way', () => {
    const { orders, grouping } = buildOrders({ asset: 0, szDecimals: 5, isBuy: true, size: 0.0123456, kind: 'market', price: 58000, takeProfit: 60000, stopLoss: 56000 });
    expect(grouping).toBe('normalTpsl');
    expect(orders[0]).toEqual({ a: 0, b: true, p: '58580', s: '0.01234', r: false, t: { limit: { tif: 'Ioc' } } });
    expect(orders[1]).toMatchObject({ b: false, r: true, s: '0.01234', t: { trigger: { isMarket: true, triggerPx: '60000', tpsl: 'tp' } } });
    expect(orders[2]).toMatchObject({ b: false, r: true, t: { trigger: { triggerPx: '56000', tpsl: 'sl' } } });
    expect(buildOrders({ asset: 1, szDecimals: 4, isBuy: false, size: 1, kind: 'limit', price: 1700 }).grouping).toBe('na');
  });
});

describe('liquidation and fees', () => {
  it('puts an isolated long below the entry and a short above it, closer at higher leverage', () => {
    const l10 = liquidationPrice({ entry: 100, size: 1, leverage: 10, maxLeverage: 40, long: true })!;
    const l20 = liquidationPrice({ entry: 100, size: 1, leverage: 20, maxLeverage: 40, long: true })!;
    const s10 = liquidationPrice({ entry: 100, size: 1, leverage: 10, maxLeverage: 40, long: false })!;
    expect(l10).toBeLessThan(100);
    expect(l20).toBeGreaterThan(l10);
    expect(s10).toBeGreaterThan(100);
    // 10x long, maintenance 1/80: liquidated after about a 8.9% fall.
    expect(l10).toBeCloseTo(91.14, 1);
  });

  it('adds Aretia builder fee to Hyperliquid fee', () => {
    const f = fees(10_000, 0.08);
    expect(f.hyperliquid).toBeCloseTo(4.5);
    expect(f.aretia).toBeCloseTo(8);
    expect(builderFeeTenths(0.08)).toBe(80);
    expect(builderFeeTenths(0.1)).toBe(100);
  });
});

describe('checking an order before it is signed', () => {
  const base = { notional: 100, margin: 20, available: 50, leverage: 5, maxLeverage: 40, size: 0.002, szDecimals: 5 };
  it('passes a sound order', () => expect(checkTicket(base).ok).toBe(true));
  it('refuses too small, too much leverage, too little margin and over the cap', () => {
    expect(checkTicket({ ...base, notional: 5 }).problem).toMatch(/Smallest order/);
    expect(checkTicket({ ...base, leverage: 50 }).problem).toMatch(/Leverage/);
    expect(checkTicket({ ...base, margin: 60 }).problem).toMatch(/Not enough/);
    expect(checkTicket({ ...base, capUsd: 10 }).problem).toMatch(/capped/);
  });
});
