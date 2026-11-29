import { describe, expect, it } from 'vitest';
import { HIDE_AFTER, nextBar } from './walletBarHide';

describe('the bottom bar while Markets is scrolled', () => {
  it('hides after scrolling down a little, not at the first pixel', () => {
    let s = { hidden: false, run: 0 };
    s = nextBar(s.hidden, 100, 110, s.run);
    expect(s.hidden).toBe(false);
    s = nextBar(s.hidden, 110, 110 + HIDE_AFTER, s.run);
    expect(s.hidden).toBe(true);
  });

  it('comes back after scrolling up a little', () => {
    let s = { hidden: true, run: 40 };
    s = nextBar(s.hidden, 400, 390, s.run);
    expect(s.hidden).toBe(true);
    s = nextBar(s.hidden, 390, 360, s.run);
    expect(s.hidden).toBe(false);
  });

  it('always shows at the top of the list', () => {
    expect(nextBar(true, 50, 4, 100).hidden).toBe(false);
  });
});
