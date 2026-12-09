import { describe, expect, it } from 'vitest';
import { ladderView, perpPeekStats, perpsRoute } from './walletPerps';

describe('the Perps address', () => {
  it('names the list or one market', () => {
    expect(perpsRoute('#/perps')).toEqual({ coin: null });
    expect(perpsRoute('#/perps/BTC')).toEqual({ coin: 'BTC' });
    expect(perpsRoute('#/perps/../x')).toEqual({ coin: null });
  });
});

describe('a market at a glance', () => {
  it('shows funding by the hour and the year, open interest, volume and leverage, leaving out what is not known', () => {
    const m = { coin: 'BTC', asset: 0, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, markPx: 60000, midPx: 60001, oraclePx: null, prevDayPx: null, change24h: 1.2, fundingHourly: 0.0000125, openInterestUsd: 2_500_000_000, volume24hUsd: 1_000_000_000 };
    const s = Object.fromEntries(perpPeekStats(m));
    expect(s['Funding 1h']).toBe('+0.0013%');
    expect(s['Funding yearly']).toBe('+11.0%');
    expect(s['Max leverage']).toBe('40x');
    expect(s.Oracle).toBeUndefined();
    expect(Object.keys(s)).toHaveLength(5);
  });
});

describe('order book view', () => {
  it('pairs bids and asks by rank, scales depth to the biggest level, and gives the buyers share', async () => {
    const { bookView } = await import('./walletPerps');
    const v = bookView({ coin: 'X', bids: [{ px: 10, sz: 30, n: 1 }, { px: 9, sz: 10, n: 1 }], asks: [{ px: 11, sz: 60, n: 1 }], time: 0 } as never, 15);
    expect(v.buyPct).toBe(40);
    expect(v.rows).toHaveLength(2);
    expect(v.rows[0]).toEqual({ bid: { px: 10, sz: 30, depth: 50 }, ask: { px: 11, sz: 60, depth: 100 } });
    expect(v.rows[1]!.ask).toBeNull();
  });
});

describe('the ladder order book (computers)', () => {
  it('keeps running totals from the best price and scales depth to the larger side', () => {
    const v = ladderView({ coin: 'X', time: 0, bids: [{ px: 9, sz: 1 }, { px: 8, sz: 3 }], asks: [{ px: 11, sz: 2 }, { px: 12, sz: 6 }] } as never, 20);
    expect(v.asks.map((l) => l.total)).toEqual([2, 8]);
    expect(v.bids.map((l) => l.total)).toEqual([1, 4]);
    expect(v.asks[1]!.depth).toBe(100);
    expect(v.bids[1]!.depth).toBe(50);
    expect(v.spread).toBe(2);
    expect(v.buyPct).toBe(33);
  });
});
