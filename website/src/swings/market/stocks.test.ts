import { describe, expect, it } from 'vitest';
import { sortStockRows, STOCKS, stocksOn } from './stocks';
import type { MarketRow } from './types';

describe('the stocks list', () => {
  it('holds each token once, with addresses in the shape of its network', () => {
    const keys = STOCKS.map((s) => `${s.chain}:${s.address.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of STOCKS) {
      if (s.chain === 'solana') expect(s.address).toMatch(/^Xs[1-9A-HJ-NP-Za-km-z]{41,42}$/);
      else expect(s.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
  });

  it('keeps out the look-alike Amazon token on Ethereum', () => {
    expect(STOCKS.some((s) => s.address.toLowerCase() === '0x9283a750b9c45c2c6ae0a79b9899c2ca06f69a74')).toBe(false);
  });

  it('gives one network or every network', () => {
    expect(stocksOn('').length).toBe(STOCKS.length);
    expect(stocksOn('bnb').every((s) => s.issuer === 'Ondo')).toBe(true);
    expect(stocksOn('polygon')).toEqual([]);
  });

  it('puts the most traded first and a stock with no price last', () => {
    const r = (symbol: string, priceUsd: number | null, volume24hUsd: number | null) => ({ symbol, priceUsd, volume24hUsd }) as MarketRow;
    expect(sortStockRows([r('A', 1, 10), r('B', null, 999), r('C', 2, 50)]).map((x) => x.symbol)).toEqual(['C', 'A', 'B']);
  });
});
