import { describe, expect, it } from 'vitest';
import { FLICK_MIN, rubberBand, SWIPE_AT, swipeAction } from './walletMarketBoard';

describe('swiping a token row', () => {
  it('trades on a long swipe left and favourites on a long swipe right', () => {
    expect(swipeAction(-SWIPE_AT)).toBe('trade');
    expect(swipeAction(SWIPE_AT)).toBe('favourite');
    expect(swipeAction(20)).toBeNull();
  });

  it('counts a quick flick before the full distance, but only the same way it moved', () => {
    expect(swipeAction(-FLICK_MIN, -1)).toBe('trade');
    expect(swipeAction(FLICK_MIN, 1)).toBe('favourite');
    expect(swipeAction(FLICK_MIN, -1)).toBeNull();
    expect(swipeAction(10, 2)).toBeNull();
  });

  it('follows the finger one to one, then resists more and more', () => {
    expect(rubberBand(80)).toBe(80);
    expect(rubberBand(-80)).toBe(-80);
    const a = rubberBand(200);
    const b = rubberBand(400);
    expect(a).toBeLessThan(200);
    expect(b).toBeGreaterThan(a);
    expect(b - a).toBeLessThan(200 - 110);
  });
});
