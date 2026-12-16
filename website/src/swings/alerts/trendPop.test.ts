import { describe, expect, it } from 'vitest';
import { pickTrend, trendWorthy, TREND_MIN_GAP_MS, TREND_REPEAT_MS } from './trendPop';
import type { MarketRow } from '../market/types';

const row = (o: Partial<MarketRow> & { h1?: number; h24?: number } = {}): MarketRow =>
  ({ chain: 'solana', address: 'A', symbol: 'PEPE', quoteSymbol: 'SOL', name: 'Pepe', icon: null, decimals: 6, pool: 'P', priceUsd: 0.01, capUsd: null, ageMs: null, txns24h: null, volume24hUsd: null, traders24h: null,
    liquidityUsd: 50_000, change: { m5: 0, h1: o.h1 ?? 12, h6: 0, h24: o.h24 ?? 30 }, ...o }) as MarketRow;

describe('trending pop-ups', () => {
  it('filters stablecoins, dust, thin pools and flat tokens', () => {
    expect(trendWorthy(row())).toBe(true);
    expect(trendWorthy(row({ symbol: 'USDC' }))).toBe(false);
    expect(trendWorthy(row({ priceUsd: 1e-12 }))).toBe(false);
    expect(trendWorthy(row({ liquidityUsd: 5_000 }))).toBe(false);
    expect(trendWorthy(row({ h1: 2, h24: 5 }))).toBe(false);
  });
  it('picks the biggest riser, then waits the gap', () => {
    const rows = [row({ address: 'A', h1: 10 }), row({ address: 'B', h1: 40 })];
    const a = pickTrend(null, rows, 1_000_000);
    expect(a.pick?.address).toBe('B');
    expect(pickTrend(a.state, rows, 1_000_000 + TREND_MIN_GAP_MS - 1).pick).toBeNull();
    const b = pickTrend(a.state, rows, 1_000_000 + TREND_MIN_GAP_MS);
    expect(b.pick?.address).toBe('A');
  });
  it('does not repeat a token for hours', () => {
    const rows = [row()];
    const t = 1e12;
    const a = pickTrend(null, rows, t);
    expect(a.pick).not.toBeNull();
    expect(pickTrend(a.state, rows, t + TREND_REPEAT_MS - 1).pick).toBeNull();
    expect(pickTrend(a.state, rows, t + TREND_REPEAT_MS).pick).not.toBeNull();
  });
});
