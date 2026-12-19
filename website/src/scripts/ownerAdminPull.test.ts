import { describe, expect, it } from 'vitest';
import { PULL_TRIGGER, pullDistance } from './ownerAdminPull';

describe('pull to refresh', () => {
  it('does nothing for an upward or zero pull', () => {
    expect(pullDistance(0)).toBe(0);
    expect(pullDistance(-30)).toBe(0);
  });
  it('resists more the further it is pulled, and a firm pull reaches the trigger', () => {
    expect(pullDistance(100)).toBeLessThan(100);
    expect(pullDistance(400) - pullDistance(300)).toBeLessThan(pullDistance(100));
    expect(pullDistance(200)).toBeGreaterThanOrEqual(PULL_TRIGGER);
    expect(pullDistance(60)).toBeLessThan(PULL_TRIGGER);
  });
});
