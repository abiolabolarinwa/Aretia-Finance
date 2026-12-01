import { describe, expect, it } from 'vitest';
import { perpActivity, perpActivityTotal } from './activity';
import type { PerpFill } from './hyperliquid';

const fill = (o: Partial<PerpFill> = {}): PerpFill => ({ coin: 'BTC', px: 60000, size: 0.05, side: 'buy', dir: 'Open Long', closedPnl: 0, fee: 1, time: 1000, hash: '0xaa', ...o });

describe('perps in Activity', () => {
  it('makes one row per order from its fills, newest first', () => {
    const rows = perpActivity([fill({ px: 60000 }), fill({ px: 60200, time: 1001 }), fill({ hash: '0xbb', dir: 'Close Long', px: 61000, closedPnl: 50, fee: 2, time: 5000 })]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ dir: 'Close Long', pnl: 48, time: 5000 });
    expect(rows[1]).toMatchObject({ dir: 'Open Long', size: 0.1, px: 60100, fee: 2, pnl: null, time: 1001 });
  });

  it('counts a flip from short to long as a close of the short', () => {
    expect(perpActivity([fill({ dir: 'Short > Long', closedPnl: -66, fee: 3 })])[0]!.pnl).toBe(-69);
  });

  it('keeps fills with no hash apart', () => {
    expect(perpActivity([fill({ hash: '0x0000' }), fill({ hash: '0x0000' })])).toHaveLength(2);
  });

  it('adds up what was made or lost after fees, openings costing their fee', () => {
    const rows = perpActivity([fill({ fee: 1 }), fill({ hash: '0xbb', dir: 'Close Long', closedPnl: 10, fee: 1, time: 2000 }), fill({ hash: '0xcc', dir: 'Liquidated Isolated Long', closedPnl: -30, fee: 0, time: 3000 })]);
    expect(perpActivityTotal(rows)).toEqual({ pnl: -22, closes: 2 });
  });
});
