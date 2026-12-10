import { describe, expect, it } from 'vitest';
import { handleOwnerConvert } from './_ownerConvert.js';

describe('owner convert', () => {
  it('answers 404 to anyone not signed in as an owner, and never quotes', async () => {
    let called = 0;
    const out = await handleOwnerConvert({ method: 'POST', origin: 'https://aretiafinance.com', authorization: null, ip: '1.1.1.1', body: { chain: 'solana', taker: '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2' }, env: { ADMIN_WALLETS: 'x' }, fetchImpl: (async () => { called++; return new Response('{}'); }) as typeof fetch, now: Date.now() });
    expect(out.status).toBe(404);
    expect(called).toBe(0);
  });
});
