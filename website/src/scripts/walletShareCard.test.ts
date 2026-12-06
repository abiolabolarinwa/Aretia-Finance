import { describe, expect, it } from 'vitest';
import { cardResolution, shareFigures } from './walletShareCard';
import type { Position } from './walletTradesPnl';

const pos = (over: Partial<Position>): Position => ({ mint: 'm', symbol: 'TAO', name: 'Bittensor', icon: null, open: true, amount: 2, price: 177, cost: 682, sold: 0, valueNow: 355.02, pnl: -326.98, pnlPct: -47.94, lastTime: 1, avgEntry: 341, buys: [1], ...over });

describe('share card words', () => {
  it('shows the dollar result, invested, average entry and current price when amounts are on', () => {
    const f = shareFigures(pos({}), true);
    expect(f).toMatchObject({ headline: '−$326.98', pct: '−47.94%', up: false });
    expect(f.cells).toEqual([['Invested', '$682.00'], ['Avg. entry', '$341.00'], ['Current', '$177.00']]);
  });
  it('hides the dollar result and the amount invested, keeping prices, when amounts are off', () => {
    const f = shareFigures(pos({ pnl: 50, pnlPct: 12.5, avgEntry: null }), false);
    expect(f).toMatchObject({ headline: '+12.50%', pct: '', up: true, cells: [['Avg. entry', '—'], ['Current', '$177.00']] });
  });
});

describe('card chart window', () => {
  const now = 1_800_000_000;
  it('picks finer candles for a recent buy and coarser for an old one', () => {
    expect(cardResolution(now - 3600, now).tf).toBe('minute');
    expect(cardResolution(now - 5 * 86400, now)).toMatchObject({ tf: 'hour', agg: 1 });
    expect(cardResolution(now - 200 * 86400, now).tf).toBe('day');
  });
});
