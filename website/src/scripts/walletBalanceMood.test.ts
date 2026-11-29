import { describe, expect, it } from 'vitest';
import { addSample, FACES, KEEP_MS, linePoints, moveSize, parseUsd, SAMPLE_EVERY_MS, trendOf, WINDOW_MS } from './walletBalanceMood';

const HOUR = 3_600_000;

describe('the wallet value the face follows', () => {
  it('reads a dollar value and ignores a hidden one', () => {
    expect(parseUsd('$1,234.56')).toBe(1234.56);
    expect(parseUsd(' $1.36 ')).toBe(1.36);
    expect(parseUsd('••••')).toBeNull();
    expect(parseUsd('—')).toBeNull();
    expect(parseUsd(null)).toBeNull();
  });

  it('notes at most one value every five minutes and keeps a week', () => {
    let s = addSample([], 10, 0);
    s = addSample(s, 11, SAMPLE_EVERY_MS - 1);
    expect(s).toEqual([{ at: 0, usd: 11 }]);
    s = addSample(s, 12, SAMPLE_EVERY_MS);
    expect(s).toHaveLength(2);
    s = addSample(s, 13, KEEP_MS + SAMPLE_EVERY_MS + 1);
    expect(s.map((x) => x.usd)).toEqual([13]);
  });

  it('grins after a rise, frowns after a fall, and stays calm for a small move', () => {
    const now = 30 * HOUR;
    expect(trendOf([{ at: now - 20 * HOUR, usd: 100 }, { at: now, usd: 110 }], now).mood).toBe('up');
    expect(trendOf([{ at: now - 20 * HOUR, usd: 100 }, { at: now, usd: 90 }], now).mood).toBe('down');
    expect(trendOf([{ at: now - 20 * HOUR, usd: 100 }, { at: now, usd: 100.2 }], now).mood).toBe('flat');
    expect(trendOf([{ at: now, usd: 100 }], now)).toMatchObject({ mood: 'flat', changePct: null });
    expect(FACES.up).not.toBe(FACES.down);
  });

  it('compares with a day ago, not with older notes', () => {
    const now = 3 * WINDOW_MS;
    const t = trendOf([{ at: now - 2 * WINDOW_MS, usd: 50 }, { at: now - 10 * HOUR, usd: 100 }, { at: now, usd: 105 }], now);
    expect(t.changePct).toBeCloseTo(5);
    expect(t.points).toHaveLength(2);
  });

  it('draws the line across the box, highest value at the top', () => {
    const pts = linePoints([{ at: 0, usd: 1 }, { at: 10, usd: 2 }], 64, 22).split(' ');
    expect(pts[0]).toBe('0.0,20.0');
    expect(pts[1]).toBe('64.0,2.0');
    expect(linePoints([{ at: 0, usd: 1 }], 64, 22)).toBe('');
  });

  it('moves more for a bigger change, up or down, within limits', () => {
    expect(moveSize(0)).toBe(0.7);
    expect(moveSize(-5)).toBe(moveSize(5));
    expect(moveSize(5)).toBeGreaterThan(moveSize(1));
    expect(moveSize(50)).toBe(moveSize(10));
  });
});
