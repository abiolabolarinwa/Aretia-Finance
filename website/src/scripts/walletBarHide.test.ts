import { describe, expect, it } from 'vitest';
import { foldShift, HIDDEN_TOP_GAP, HIDE_AFTER, nextBar } from './walletBarHide';

describe('the bottom bar while Markets is scrolled', () => {
  it('hides after scrolling down a little, not at the first pixel', () => {
    let s = { hidden: false, run: 0 };
    s = nextBar(s.hidden, 100, 110, s.run);
    expect(s.hidden).toBe(false);
    s = nextBar(s.hidden, 110, 110 + HIDE_AFTER, s.run);
    expect(s.hidden).toBe(true);
  });

  it('comes back the moment the list is scrolled up', () => {
    let s = { hidden: true, run: 40 };
    s = nextBar(s.hidden, 400, 398, s.run);
    expect(s.hidden).toBe(true);
    s = nextBar(s.hidden, 398, 392, s.run);
    expect(s.hidden).toBe(false);
  });

  it('always shows at the top of the list', () => {
    expect(nextBar(true, 50, 4, 100).hidden).toBe(false);
  });
});

describe('how far the top section slides away', () => {
  it('moves the list top to just under the status bar, never downwards', () => {
    expect(foldShift(260, 24)).toBe(260 - 24 - HIDDEN_TOP_GAP);
    expect(foldShift(10, 24)).toBe(0);
  });
});
