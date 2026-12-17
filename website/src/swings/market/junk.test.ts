import { describe, expect, it } from 'vitest';
import { looksJunk } from './junk';

const row = (symbol: string, name: string, h24: number | null, liquidityUsd: number | null) => ({ symbol, name, liquidityUsd, change: { m5: null, h1: null, h6: null, h24 } });

describe('looksJunk', () => {
  it('flags tokens named as fakes', () => {
    expect(looksJunk(row('SCAM', 'BNBSCAM', 5, 1_000_000))).toBe(true);
    expect(looksJunk(row('X', 'Honeypot coin', 5, 1_000_000))).toBe(true);
  });
  it('flags an impossible day on a thin pool only', () => {
    expect(looksJunk(row('ETH3.0', 'ethereum 3.0', 1500, 8_000))).toBe(true);
    expect(looksJunk(row('BIG', 'Big', 1500, 2_000_000))).toBe(false);
    expect(looksJunk(row('UP', 'Up', 300, 8_000))).toBe(false);
  });
  it('keeps ordinary names', () => {
    expect(looksJunk(row('SCRUB', 'Scrubber', 2, 100_000))).toBe(false);
  });
});
