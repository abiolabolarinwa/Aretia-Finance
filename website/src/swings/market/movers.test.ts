import { describe, expect, it } from 'vitest';
import { pickMovers } from './movers';
import { STOCKS } from './stocks';
import type { MarketRow } from './types';

const row = (symbol: string, o: Partial<MarketRow> & { h24?: number } = {}): MarketRow =>
  ({ chain: 'solana', address: symbol, symbol, name: symbol, icon: null, priceUsd: 1, liquidityUsd: 100_000, volume24hUsd: 100_000, txns24h: 500, ageMs: 9e9, change: { m5: null, h1: null, h6: null, h24: o.h24 ?? 0 }, ...o }) as MarketRow;

describe('pickMovers', () => {
  it('names the biggest riser, the most traded and the newest', () => {
    const got = pickMovers([row('UP', { h24: 80 }), row('BUSY', { volume24hUsd: 9e6 }), row('BABY', { ageMs: 60_000 }), row('OLD', { h24: 5 })]);
    expect(got.map((m) => [m.kind, m.row.symbol])).toEqual([['gainer', 'UP'], ['traded', 'BUSY'], ['new', 'BABY']]);
  });
  it('leaves out thin rows, wrapped coins, dollar coins and tokenised shares', () => {
    const s = STOCKS[0]!;
    const got = pickMovers([row('THIN', { h24: 9000, liquidityUsd: 900 }), row('WETH', { h24: 3 }), row('wstETH', { h24: 3 }), row('hSOL', { h24: 3 }), row('USDC', { h24: 1 }), row(s.symbol, { chain: s.chain, address: s.address, h24: 20 }), row('NVDA', { chain: 'robinhood', h24: 9 })]);
    expect(got).toEqual([]);
  });
  it('does not name a rise over 500% as the top gainer', () => {
    expect(pickMovers([row('PUMP', { h24: 1500 }), row('REAL', { h24: 40 })])[0]?.row.symbol).toBe('REAL');
  });
  it('never names one token twice, and does not call a falling token a gainer', () => {
    expect(pickMovers([row('ONE', { h24: 10, ageMs: 1000 })]).map((m) => m.kind)).toEqual(['gainer']);
    expect(pickMovers([row('DOWN', { h24: -10 })]).map((m) => m.kind)).toEqual(['traded']);
  });
});
