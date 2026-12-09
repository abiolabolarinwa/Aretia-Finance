import { describe, expect, it } from 'vitest';
import { parsePerpsRevenue } from './_adminStats';

describe('parsePerpsRevenue', () => {
  it('reads the builder fees from Hyperliquid\'s referral answer', () => {
    expect(parsePerpsRevenue({ builderRewards: '12.5', unclaimedRewards: '2.5', claimedRewards: '10.0' })).toEqual({ earnedUsd: 12.5, unclaimedUsd: 2.5, claimedUsd: 10 });
    expect(parsePerpsRevenue({ builderRewards: '0.0', unclaimedRewards: '0.0', claimedRewards: '0.0' })).toEqual({ earnedUsd: 0, unclaimedUsd: 0, claimedUsd: 0 });
  });
  it('gives null for anything else', () => {
    expect(parsePerpsRevenue(null)).toBeNull();
    expect(parsePerpsRevenue({ error: 'x' })).toBeNull();
  });
});
