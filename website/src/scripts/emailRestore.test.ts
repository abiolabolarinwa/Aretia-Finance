import { describe, expect, it, vi } from 'vitest';
import { restoreWithRetries, sessionEnded } from './emailRestore';

const wait = async (): Promise<void> => undefined;
const never = (): boolean => false;

describe('an email sign-in coming back after a refresh', () => {
  it('is tried again after a hiccup, instead of leaving the person signed out', async () => {
    const attempt = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(true);
    expect(await restoreWithRetries({ attempt, wait, stopped: never })).toBe('restored');
    expect(attempt).toHaveBeenCalledTimes(3);
  });
  it('ends only when the service says the session is over', async () => {
    const over = Object.assign(new Error('No tokens found in storage'), { code: 'missing_or_invalid_token' });
    const attempt = vi.fn().mockRejectedValue(over);
    expect(await restoreWithRetries({ attempt, wait, stopped: never })).toBe('ended');
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(await restoreWithRetries({ attempt: async () => false, wait, stopped: never })).toBe('ended');
    expect(sessionEnded(new Error('timeout'))).toBe(false);
  });
  it('gives up after its last wait without calling the session over', async () => {
    const attempt = vi.fn().mockRejectedValue(new Error('timeout'));
    expect(await restoreWithRetries({ attempt, wait, stopped: never, waits: [1, 1] })).toBe('gave-up');
    expect(attempt).toHaveBeenCalledTimes(3);
  });
  it('steps aside when the person signs in or out by hand', async () => {
    let byHand = false;
    const attempt = vi.fn().mockImplementation(async () => {
      byHand = true;
      throw new Error('timeout');
    });
    expect(await restoreWithRetries({ attempt, wait, stopped: () => byHand })).toBe('stopped');
  });
});
