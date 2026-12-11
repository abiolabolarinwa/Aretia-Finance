import { describe, expect, it, vi } from 'vitest';
import { notReadyYet, whenReady } from './wallet.js';

const notReady = Object.assign(new Error('The embedded wallet took too long to become ready, so the request was not sent. Try again.'), { stage: 'ready' });
const mayHaveSent = Object.assign(new Error('The embedded wallet did not respond in time.'), { stage: 'request' });

describe('email wallet not ready yet', () => {
  it('recognises only the stage where nothing was sent', () => {
    expect(notReadyYet(notReady)).toBe(true);
    expect(notReadyYet(mayHaveSent)).toBe(false);
    expect(notReadyYet(new Error('User rejected'))).toBe(false);
  });
  it('retries a not-ready request until the wallet answers', async () => {
    const run = vi.fn().mockRejectedValueOnce(notReady).mockRejectedValueOnce(notReady).mockResolvedValue('sig');
    await expect(whenReady(run, 6, 1)).resolves.toBe('sig');
    expect(run).toHaveBeenCalledTimes(3);
  });
  it('never repeats a request that may have been sent, or a refusal', async () => {
    const run = vi.fn().mockRejectedValue(mayHaveSent);
    await expect(whenReady(run, 6, 1)).rejects.toBe(mayHaveSent);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('gives up after the last try', async () => {
    const run = vi.fn().mockRejectedValue(notReady);
    await expect(whenReady(run, 3, 1)).rejects.toBe(notReady);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
