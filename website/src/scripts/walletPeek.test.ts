import { describe, expect, it } from 'vitest';
import { peekStats } from './walletPeek';
import type { MarketRow } from '../swings/market/types.js';

const row = (over: Partial<MarketRow> = {}): MarketRow =>
  ({ chain: 'solana', address: 'A', symbol: 'BONK', name: 'Bonk', quoteSymbol: 'SOL', icon: null, decimals: 5, pool: 'P', priceUsd: 0.00002, capUsd: 1_500_000, ageMs: 3_600_000, txns24h: 1200, volume24hUsd: 250_000, traders24h: 300, change: { m5: 1, h1: 2, h6: -3, h24: 4 }, liquidityUsd: 80_000, ...over }) as MarketRow;

describe('the quick look at a token', () => {
  it('lists the numbers that are known, market cap first', () => {
    const s = peekStats(row());
    expect(s[0]![0]).toBe('Market cap');
    expect(s.map(([k]) => k)).toEqual(['Market cap', 'Liquidity', 'Volume 24h', 'Trades 24h', 'Traders 24h', 'Age']);
  });

  it('leaves out what is not known, and says FDV when the cap is one', () => {
    const s = peekStats(row({ liquidityUsd: null, traders24h: null, capIsFdv: true }));
    expect(s.map(([k]) => k)).toEqual(['FDV', 'Volume 24h', 'Trades 24h', 'Age']);
  });
});
