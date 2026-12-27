import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetSwap, resendSwap, submitProtected } from './walletSwap';
import { base58Encode } from './solanaWcCore';
import { assessMevExposure, wantsPrivate } from '../swings/core/mev';

const bytes = new Uint8Array(120).map((_, i) => (i === 0 ? 1 : i));
const id = base58Encode(bytes.slice(1, 65));
afterEach(() => {
  forgetSwap(id);
  vi.unstubAllGlobals();
});

describe('sending a swap privately', () => {
  it('returns the swap id, and repeats it only the private way', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', f);
    expect(await submitProtected(bytes)).toBe(id);
    expect(await resendSwap(id, Date.now() + 3_000)).toBe(false);
    expect(await resendSwap(id, Date.now() + 6_000)).toBe(true);
    expect((f.mock.calls as unknown as [string][]).map((c) => c[0])).toEqual(['/api/swings-submit', '/api/swings-submit']);
  });
  it('says nothing was sent only when that is certain', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 422 }));
    await expect(submitProtected(bytes)).rejects.toThrow('nothing was sent');
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 502 }));
    expect(await submitProtected(bytes)).toBe(id);
    vi.stubGlobal('fetch', async () => {
      throw new Error('dropped');
    });
    expect(await submitProtected(bytes)).toBe(id);
  });
  it('is chosen by itself only for trades bots are likely to target', () => {
    expect(wantsPrivate(50, 10)).toBe(false);
    expect(wantsPrivate(300, null)).toBe(true);
    expect(wantsPrivate(50, 400)).toBe(true);
    expect(assessMevExposure(500, 400, true).note).toMatch(/not a guarantee/);
  });
});
