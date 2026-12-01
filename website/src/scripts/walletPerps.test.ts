import { describe, expect, it } from 'vitest';
import { perpPeekStats, perpsRoute } from './walletPerps';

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
