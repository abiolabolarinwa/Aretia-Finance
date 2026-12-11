import { describe, expect, it } from 'vitest';
import { parsePlace, PULL_AT, pullDistance } from './walletPullRefresh';

describe('pull to refresh', () => {
  it('follows the finger, then slows down past the point where it loads', () => {
    expect(pullDistance(-10)).toBe(0);
    expect(pullDistance(40)).toBe(20);
    expect(pullDistance(PULL_AT)).toBe(PULL_AT / 2);
    expect(pullDistance(PULL_AT * 2)).toBe(PULL_AT);
    expect(pullDistance(PULL_AT * 2 + 100)).toBeCloseTo(PULL_AT + 15);
  });
});

describe('the place kept across a pull to refresh', () => {
  it('reads the saved page, choices and scroll', () => {
    const p = parsePlace(JSON.stringify({ path: '/wallet#/swings', scrollY: 120, listTop: 900, chain: 'Solana', kind: 'trending', pay: null }));
    expect(p).toEqual({ path: '/wallet#/swings', scrollY: 120, listTop: 900, chain: 'Solana', kind: 'trending', pay: null });
  });
  it('still reads the older plain path', () => {
    expect(parsePlace('/wallet#/send')).toMatchObject({ path: '/wallet#/send', scrollY: 0, chain: null });
  });
  it('ignores damaged or missing values', () => {
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace('{nope')).toBeNull();
    expect(parsePlace(JSON.stringify({ scrollY: 5 }))).toBeNull();
    expect(parsePlace(JSON.stringify({ path: '/wallet', scrollY: -3, listTop: 'x' }))).toMatchObject({ scrollY: 0, listTop: 0 });
  });
});
