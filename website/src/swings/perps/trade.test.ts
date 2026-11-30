import { describe, expect, it } from 'vitest';
import { buildOrders, builderFeeTenths, checkTicket, fees, liquidationPrice, marketLimitPrice, roundPrice, roundSize } from './trade';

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
    expect(checkTicket({ ...base, notional: 5 }).problem).toMatch(/smallest order/);
    expect(checkTicket({ ...base, leverage: 50 }).problem).toMatch(/Leverage/);
    expect(checkTicket({ ...base, margin: 60 }).problem).toMatch(/Not enough/);
    expect(checkTicket({ ...base, capUsd: 10 }).problem).toMatch(/capped/);
  });
});
