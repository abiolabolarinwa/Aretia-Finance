import { describe, expect, it } from 'vitest';
import { liquidationDistance, perpAlerts, MAX_FILL_ALERTS } from './alerts';
import type { PerpAccount, PerpFill, PerpPosition } from './hyperliquid';

const pos = (o: Partial<PerpPosition> = {}): PerpPosition => ({
  coin: 'BTC',
  size: 0.1,
  side: 'long',
  entryPx: 60000,
  positionValue: 6000,
  unrealizedPnl: 0,
  roePct: 0,
  liquidationPx: 50000,
  leverage: { type: 'isolated', value: 10 },
  marginUsed: 600,
  fundingSinceOpen: 0,
  ...o,
});
const acct = (positions: PerpPosition[] = []): PerpAccount => ({ accountValue: 1000, withdrawable: 400, marginUsed: 600, positions, time: 0 });
const fill = (o: Partial<PerpFill> = {}): PerpFill => ({ coin: 'BTC', px: 60000, size: 0.05, side: 'buy', dir: 'Open Long', closedPnl: 0, fee: 1, time: 1000, hash: '0x', ...o });

describe('perps alerts', () => {
  it('does not announce old history on the first reading', () => {
    const r = perpAlerts(null, acct([pos()]), [fill(), fill({ time: 2000 })]);
    expect(r.alerts).toEqual([]);
    expect(r.state.lastFill).toBe(2000);
  });

  it('tells about new fills once, the pieces of one order summed', () => {
    const fills = [fill({ time: 3000, px: 60000 }), fill({ time: 3001, px: 60200 }), fill({ time: 1000 })];
    const r = perpAlerts({ lastFill: 2000, warned: [] }, acct(), fills);
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0]).toMatchObject({ title: 'BTC: Open Long filled', tone: 'info' });
    expect(r.alerts[0]!.detail).toBe('0.1 at $60,100');
    expect(perpAlerts(r.state, acct(), fills).alerts).toEqual([]);
  });

  it('gives the profit or loss of a close, after fees', () => {
    const win = perpAlerts({ lastFill: 0, warned: [] }, acct(), [fill({ dir: 'Close Long', closedPnl: 21, fee: 1 })]).alerts[0]!;
    expect(win.tone).toBe('up');
    expect(win.detail).toMatch(/profit \+\$20\.00/);
    const loss = perpAlerts({ lastFill: 0, warned: [] }, acct(), [fill({ dir: 'Close Short', closedPnl: -5, fee: 1 })]).alerts[0]!;
    expect(loss.tone).toBe('down');
    expect(loss.detail).toMatch(/loss −\$6\.00/);
  });

  it('sums up a burst instead of ringing for every fill', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((coin, i) => fill({ coin, time: 10 + i }));
    const r = perpAlerts({ lastFill: 0, warned: [] }, acct(), many);
    expect(r.alerts).toHaveLength(MAX_FILL_ALERTS);
    expect(r.alerts[0]!.title).toBe('3 more orders filled');
    expect(r.alerts[3]!.title).toBe('F: Open Long filled');
  });

  it('warns once when a position nears liquidation, again only after it moved away', () => {
    expect(liquidationDistance(pos(), { BTC: 52000 })).toBeCloseTo(0.0385, 3);
    const near = perpAlerts({ lastFill: 0, warned: [] }, acct([pos()]), [], { BTC: 52000 });
    expect(near.alerts[0]).toMatchObject({ title: 'BTC long is near liquidation', tone: 'down' });
    expect(perpAlerts(near.state, acct([pos()]), [], { BTC: 51900 }).alerts).toEqual([]);
    const away = perpAlerts(near.state, acct([pos()]), [], { BTC: 58000 });
    expect(away.state.warned).toEqual([]);
    expect(perpAlerts(away.state, acct([pos()]), [], { BTC: 52000 }).alerts).toHaveLength(1);
  });

  it('uses the position own value for the price when no live price is given, and forgets closed positions', () => {
    const r = perpAlerts({ lastFill: 0, warned: ['ETH:short'] }, acct([pos({ positionValue: 5100 })]), []);
    expect(r.alerts[0]!.title).toMatch(/near liquidation/);
    expect(r.state.warned).toEqual(['BTC:long']);
  });
});
