import { describe, expect, it } from 'vitest';
import { BULLISH_RULE, BULLISH_TEXT, isBullish } from './bullish.js';
import type { MarketRow } from './types.js';

const row = (over: Partial<Pick<MarketRow, 'change' | 'txns24h' | 'traders24h' | 'liquidityUsd'>> = {}): Pick<MarketRow, 'change' | 'txns24h' | 'traders24h' | 'liquidityUsd'> => ({
  change: { m5: 1, h1: 2, h6: 3, h24: 4 },
  txns24h: 50,
  traders24h: 20,
  liquidityUsd: 5_000,
  ...over,
});

describe('the bullish rule', () => {
  it('needs a rise over both the hour and the day, with enough trades, wallets and liquidity', () => {
    expect(isBullish(row())).toBe(true);
    expect(isBullish(row({ change: { m5: 1, h1: -0.1, h6: 3, h24: 4 } }))).toBe(false);
    expect(isBullish(row({ change: { m5: 1, h1: 2, h6: 3, h24: 0 } }))).toBe(false);
    expect(isBullish(row({ change: { m5: null, h1: null, h6: null, h24: 4 } }))).toBe(false);
    expect(isBullish(row({ txns24h: BULLISH_RULE.minTrades24h - 1 }))).toBe(false);
    expect(isBullish(row({ txns24h: null }))).toBe(false);
    expect(isBullish(row({ traders24h: BULLISH_RULE.minTraders24h - 1 }))).toBe(false);
    expect(isBullish(row({ liquidityUsd: BULLISH_RULE.minLiquidityUsd - 1 }))).toBe(false);
    expect(isBullish(row({ liquidityUsd: null }))).toBe(false);
  });
  it('does not hold a source that does not count wallets to the wallet part of the rule', () => {
    expect(isBullish(row({ traders24h: null }))).toBe(true);
  });
  it('states its own rule in words', () => {
    expect(BULLISH_TEXT).toContain('last hour');
    expect(BULLISH_TEXT).toContain('24 hours');
    expect(BULLISH_TEXT).toContain('$1,000');
    expect(BULLISH_TEXT).toContain('turn it off');
  });
});

