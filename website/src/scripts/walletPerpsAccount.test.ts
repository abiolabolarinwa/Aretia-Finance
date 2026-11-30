import { describe, expect, it } from 'vitest';
import { livePnl } from './walletPerpsAccount';
import type { PerpPosition } from '../swings/perps/hyperliquid';

const pos = (coin: string, size: number, entryPx: number, unrealizedPnl: number): PerpPosition => ({ coin, size, side: size > 0 ? 'long' : 'short', entryPx, positionValue: 0, unrealizedPnl, roePct: null, liquidationPx: null, leverage: { type: 'cross', value: 1 }, marginUsed: 0, fundingSinceOpen: null });

describe('the account profit and loss', () => {
  it('follows the live price where there is one, and Hyperliquid figure where there is not', () => {
    expect(livePnl([pos('BTC', 0.01, 58000, 3), pos('ETH', -1.5, 1700, 109)], { BTC: 59000 })).toBeCloseTo(10 + 109);
  });
});
