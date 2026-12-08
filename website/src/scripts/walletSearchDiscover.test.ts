import { describe, expect, it } from 'vitest';
import { changeText, priceText, topPerps } from './walletSearchDiscover';
import type { PerpMarket } from '../swings/perps/hyperliquid';

describe('the search panel cards', () => {
  it('writes prices and changes', () => {
    expect(priceText(47626)).toBe('$47,626');
    expect(priceText(1.5)).toBe('$1.50');
    expect(priceText(0.0000123)).toBe('$0.0000123');
    expect(changeText(12.34)).toBe('+12.3%');
    expect(changeText(-4)).toBe('-4.0%');
    expect(changeText(null)).toBe('');
  });
  it('puts the busiest perps first', () => {
    const m = (coin: string, v: number | null) => ({ coin, volume24hUsd: v }) as PerpMarket;
    expect(topPerps([m('A', 5), m('B', 50), m('C', 0), m('D', null)]).map((x) => x.coin)).toEqual(['B', 'A']);
  });
});
