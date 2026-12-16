import { describe, expect, it } from 'vitest';
import { liqWarnings, positionKey, type LiqWarnState } from './liqWarn';
import type { PerpPosition } from './hyperliquid';

const pos = (o: Partial<PerpPosition> = {}): PerpPosition => ({
  coin: 'BTC', size: 0.1, side: 'long', entryPx: 60000, positionValue: 6000, unrealizedPnl: 0, roePct: 0, liquidationPx: 50000,
  leverage: { type: 'isolated', value: 10 }, marginUsed: 600, fundingSinceOpen: 0, ...o,
});
const run = (state: LiqWarnState, mid: number, p = pos()) => liqWarnings(state, [p], { [p.coin]: mid });

describe('liquidation pop-up levels', () => {
  it('stays quiet more than 1% away', () => {
    expect(run({}, 51000).warnings).toEqual([]);
  });
  it('warns once at 1%, then once at 0.5%, never twice', () => {
    let s: LiqWarnState = {};
    let r = run(s, 50500); // 0.99%
    expect(r.warnings.map((w) => w.level)).toEqual([1]);
    expect(r.warnings[0]!.detail).toMatch(/add to the position, or close/);
    s = r.state;
    r = run(s, 50400);
    expect(r.warnings).toEqual([]);
    s = r.state;
    r = run(s, 50240); // 0.48%
    expect(r.warnings.map((w) => w.level)).toEqual([2]);
    s = r.state;
    expect(run(s, 50100).warnings).toEqual([]);
    expect(run(s, 50600).warnings).toEqual([]); // back between 1% and 2%: not re-armed
  });
  it('a jump straight under 0.5% gives just the 0.5% warning', () => {
    expect(run({}, 50200).warnings.map((w) => w.level)).toEqual([2]);
  });
  it('re-arms after moving more than 2% away', () => {
    const s = run({}, 50200).state;
    const away = run(s, 52000).state;
    expect(run(away, 50400).warnings.map((w) => w.level)).toEqual([1]);
  });
  it('a changed position (new size) is warned afresh, and closed positions are forgotten', () => {
    const s = run({}, 50400).state;
    expect(run(s, 50400, pos({ size: 0.2 })).warnings).toHaveLength(1);
    expect(liqWarnings(s, [], {}).state).toEqual({});
    expect(Object.keys(s)).toEqual([positionKey(pos())]);
  });
  it('works for shorts (price above liquidation)', () => {
    const p = pos({ side: 'short', size: -0.1, liquidationPx: 70000 });
    expect(run({}, 69400, p).warnings.map((w) => w.level)).toEqual([1]);
  });
  it('ignores positions without a liquidation price', () => {
    expect(run({}, 50000, pos({ liquidationPx: null })).warnings).toEqual([]);
  });
});
