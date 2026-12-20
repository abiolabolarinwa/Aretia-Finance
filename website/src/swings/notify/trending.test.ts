import { describe, expect, it } from 'vitest';
import { pickTrending, trendKey, trendRows, TREND_GAP_MS, type TrendRow } from './trending';

const now = Date.UTC(2026, 11, 20, 12);
const row = (o: Partial<TrendRow> & { sym?: string; h1?: number | null; h24?: number | null; logo?: string | null; addr?: string } = {}): TrendRow => ({
  chain: o.chain ?? 'solana',
  base: { address: o.addr ?? 'Mint111', symbol: o.sym ?? 'PEPE', logo: o.logo === undefined ? 'https://cdn.example/pepe.png' : o.logo },
  changePct: { h1: o.h1 === undefined ? 12 : o.h1, h24: o.h24 === undefined ? 30 : o.h24 },
});

describe('trending phone alerts', () => {
  it('picks a moving token with its picture and a link to its page', () => {
    const p = pickTrending([row()], new Set(), null, now);
    expect(p?.message).toEqual({ kind: 'trending', title: 'PEPE is trending +12.0%', body: 'In the last hour. Tap to see the chart.', url: '/wallet/solana/Mint111', image: 'https://cdn.example/pepe.png' });
    expect(p?.key).toBe(trendKey('solana', 'Mint111', now));
  });

  it('uses the day move when the hour is quiet', () => {
    expect(pickTrending([row({ h1: 2, h24: 140 })], new Set(), null, now)?.message.title).toBe('PEPE is trending +140%');
  });

  it('skips tokens that have not moved, have no picture or no name, or were sent today', () => {
    const rows = [row({ h1: 1, h24: 5 }), row({ logo: null, addr: 'A' }), row({ logo: 'http://x/y.png', addr: 'B' }), row({ sym: ' ', addr: 'C' }), row({ addr: 'D' }), row({ addr: 'E', sym: 'WIF' })];
    const p = pickTrending(rows, new Set([trendKey('solana', 'D', now)]), null, now);
    expect(p?.message.title).toMatch(/^WIF/);
  });

  it('sends at most one every few hours', () => {
    expect(pickTrending([row()], new Set(), now - TREND_GAP_MS + 60_000, now)).toBeNull();
    expect(pickTrending([row()], new Set(), now - TREND_GAP_MS, now)).not.toBeNull();
  });

  it('reads the index answer and ignores what it does not expect', () => {
    expect(trendRows(null)).toEqual([]);
    expect(trendRows({ data: { ranked: [{ chain: 'mars', base: { address: 'x', symbol: 'X' } }, { chain: 'bnb', base: { address: '0xab', symbol: 'CAKE', logo: 'https://l/c.png' }, changePct: { h1: 9, h24: null } }] } })).toEqual([
      { chain: 'bnb', base: { address: '0xab', symbol: 'CAKE', logo: 'https://l/c.png' }, changePct: { h1: 9, h24: null } },
    ]);
  });
});
