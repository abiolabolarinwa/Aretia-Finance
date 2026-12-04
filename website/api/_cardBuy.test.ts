import { describe, expect, it } from 'vitest';
import { CARD_TOKEN, cardAmount, cardEnvOf, handleCardBuy } from './_cardBuy';

const ME = '0x' + '1'.repeat(40);
const KEYS = { CROSSMINT_SERVER_KEY: 'sk_production_x', CROSSMINT_CLIENT_KEY: 'ck_production_y' };
const run = (body: unknown, env: Record<string, string> = KEYS, fetchImpl: typeof fetch = async () => new Response('{}')) =>
  handleCardBuy({ method: 'POST', origin: 'https://aretiafinance.org', ip: '2.2.2.2', contentType: 'application/json', body: JSON.stringify(body), env: { ...env, ALLOWED_ORIGINS: 'https://aretiafinance.org' } as never, fetchImpl, now: Date.now() });

describe('card-buy', () => {
  it('is off without both keys', async () => {
    expect((await run({ action: 'config' }, {})).status).toBe(503);
    expect((await run({ action: 'config' }, { CROSSMINT_SERVER_KEY: 'sk_production_x' })).status).toBe(503);
  });

  it('says production or staging from the key, and gives only the public key', async () => {
    const out = JSON.parse((await run({ action: 'config' })).body);
    expect(out).toMatchObject({ on: true, env: 'production', clientKey: 'ck_production_y' });
    expect(JSON.stringify(out)).not.toContain('sk_');
    expect(cardEnvOf('sk_staging_1')).toBe('staging');
  });

  it('checks the amount', () => {
    expect(cardAmount('25')).toBe('25');
    expect(cardAmount('9.99')).toBeNull();
    expect(cardAmount('2001')).toBeNull();
    expect(cardAmount('10.123')).toBeNull();
  });

  it('links the wallet, then orders native USDC on Arbitrum to that same wallet', async () => {
    const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
    const f = (async (u: string, init?: RequestInit) => {
      calls.push({ url: String(u), method: String(init?.method), body: JSON.parse(String(init?.body ?? '{}')) });
      if (String(u).endsWith('/orders')) return new Response(JSON.stringify({ clientSecret: 's', order: { orderId: 'abcdef12-3456-7890-abcd-ef1234567890', phase: 'payment', payment: { status: 'requires-recipient-verification', preparation: { message: 'sign me' } } } }));
      return new Response('{}');
    }) as typeof fetch;
    const out = await run({ action: 'order', email: 'A@b.co', wallet: ME, amount: '50', tokenLocator: 'evil' }, KEYS, f);
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body)).toMatchObject({ orderId: 'abcdef12-3456-7890-abcd-ef1234567890', clientSecret: 's', verify: 'sign me' });
    expect(calls[0]!.url).toBe(`https://www.crossmint.com/api/2025-06-09/users/${encodeURIComponent('email:a@b.co')}/linked-wallets/${ME}`);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[1]!.body).toEqual({ recipient: { walletAddress: ME }, payment: { method: 'card', receiptEmail: 'a@b.co' }, lineItems: [{ tokenLocator: CARD_TOKEN.production, executionParameters: { mode: 'exact-in', amount: '50' } }] });
  });

  it('refuses bad input', async () => {
    expect((await run({ action: 'order', email: 'nope', wallet: ME, amount: '50' })).status).toBe(400);
    expect((await run({ action: 'order', email: 'a@b.co', wallet: 'x', amount: '50' })).status).toBe(400);
    expect((await run({ action: 'status', orderId: '../x' })).status).toBe(400);
    expect((await run({ action: 'prove', email: 'a@b.co', wallet: ME, signature: '0x12' })).status).toBe(400);
  });
});
