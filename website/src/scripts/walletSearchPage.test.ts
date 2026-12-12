import { describe, expect, it } from 'vitest';
import type { MarketRow } from '../swings/market/types.js';
import { risingWithValue } from './walletSearchPage';

const row = (o: Partial<MarketRow>): MarketRow => ({ chain: 'ethereum', address: '0x1', symbol: 'A', quoteSymbol: 'WETH', name: 'A', icon: null, decimals: 18, pool: '0xp', priceUsd: 1, capUsd: 5e6, ageMs: 1e9, txns24h: 100, volume24hUsd: 1e5, traders24h: 10, liquidityUsd: 2e5, change: { m5: 0, h1: 0, h6: 0, h24: 5 }, ...o }) as MarketRow;

describe('Rising now', () => {
  it('keeps tokens up at least 1% with $1M value and $100K liquidity, once each', () => {
    const rows = [row({ address: '0xa' }), row({ address: '0xa' }), row({ address: '0xb', capUsd: 5e5 }), row({ address: '0xc', liquidityUsd: 5e4 }), row({ address: '0xd', change: { m5: 0, h1: 0, h6: 0, h24: 0.5 } as MarketRow['change'] })];
    expect(risingWithValue(rows).map((r) => r.address)).toEqual(['0xa']);
  });
});
