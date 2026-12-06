import { describe, expect, it } from 'vitest';
import { shareFigures } from './walletShareCard';
import type { Position } from './walletTradesPnl';

const pos = (over: Partial<Position>): Position => ({ mint: 'm', symbol: 'TAO', name: 'Bittensor', icon: null, open: true, amount: 2, price: 177, cost: 682, sold: 0, valueNow: 355.02, pnl: -326.98, pnlPct: -47.94, lastTime: 1, ...over });

describe('share card words', () => {
  it('shows the dollar result and figures when amounts are on', () => {
    const f = shareFigures(pos({}), true);
    expect(f).toMatchObject({ headline: '−$326.98', pct: '−47.94%', up: false });
    expect(f.cells.map((c) => c[0])).toEqual(['Invested', 'Value now', 'Price now']);
  });
  it('shows only the percentage when amounts are hidden', () => {
    const f = shareFigures(pos({ pnl: 50, pnlPct: 12.5, open: false }), false);
    expect(f).toMatchObject({ headline: '+12.50%', pct: '', up: true, cells: [['Status', 'Closed']] });
  });
});
