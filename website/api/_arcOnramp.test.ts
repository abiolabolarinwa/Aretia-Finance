import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSIONS_PER_MINUTE, arcOnrampMode, handleArcOnramp, referrerHost } from './_arcOnramp';
import { resolveEndpoint } from './_cfLocal';
import { resetRateLimit } from './_rpcProxy';

const ME = '0x' + 'aB'.repeat(20);
const TEST = 'TEST_API_KEY:id123:secret456';
const LIVE = 'LIVE_API_KEY:id123:secret456';
const run = (body: unknown, o: { env?: Record<string, string>; fetchImpl?: typeof fetch; origin?: string } = {}) =>
  handleArcOnramp({
    method: 'POST',
    origin: o.origin ?? 'https://aretiafinance.com',
    ip: '3.3.3.3',
    contentType: 'application/json',
    body: JSON.stringify(body),
    env: (o.env ?? { CIRCLE_API_KEY: TEST }) as never,
    fetchImpl: o.fetchImpl ?? (async () => new Response('{}', { status: 500 })),
    now: 1_800_000_000_000,
  });

beforeEach(() => resetRateLimit());

describe('arc-onramp', () => {
  it('is reached at /api/arc-onramp', () => {
    expect(resolveEndpoint('/api/arc-onramp')).toEqual({ name: 'swings-data', query: { route: 'arc-onramp' } });
  });

  it('is off without a key, and a live key alone does not start real sales', async () => {
    expect((await run({ action: 'config' }, { env: {} })).status).toBe(503);
    expect((await run({ action: 'session', wallet: ME }, { env: { CIRCLE_API_KEY: LIVE } })).status).toBe(503);
    expect(arcOnrampMode({ CIRCLE_API_KEY: LIVE, ARC_ONRAMP_LIVE: '1' })).toBe('live');
    expect(arcOnrampMode({ CIRCLE_API_KEY: TEST, ARC_ONRAMP_LIVE: '1' })).toBe('sandbox');
    expect(arcOnrampMode({ CIRCLE_API_KEY: 'something-else' })).toBeNull();
  });

  it('says it is the sandbox and never gives the key', async () => {
    const out = await run({ action: 'config' });
    expect(JSON.parse(out.body)).toEqual({ on: true, mode: 'sandbox' });
    expect(out.body).not.toContain('secret456');
  });

  it('refuses other sites and bad wallets', async () => {
    expect((await run({ action: 'config' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await run({ action: 'session', wallet: 'nope' })).status).toBe(400);
    expect((await run({ action: 'session', wallet: '0x' + '0'.repeat(40) })).status).toBe(400);
  });

  it("asks Circle's sandbox for a session for that wallet, USDC on Arc only, with this site's host", async () => {
    const calls: { url: string; auth: string | null; body: string }[] = [];
    const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(u), auth: new Headers(init?.headers).get('authorization'), body: String(init?.body ?? '') });
      return new Response('{}', { status: 401 });
    }) as typeof fetch;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = await run({ action: 'session', wallet: ME, referrerDomain: 'evil.example' }, { fetchImpl: f });
    expect(calls[0]!.url).toBe('https://api-test.circle.com/v1/stablecoinKits/sessions');
    expect(calls[0]!.auth).toBe(`Bearer ${TEST}`);
    expect(calls[0]!.body).toContain(ME);
    expect(calls[0]!.body).toContain('aretiafinance.com');
    expect(calls[0]!.body).not.toContain('evil.example');
    // A refusal from Circle is answered plainly, with no key in the answer or the log.
    expect(out.status).toBe(502);
    expect(out.body).not.toContain('secret456');
    expect(JSON.stringify(quiet.mock.calls)).not.toContain('secret456');
    quiet.mockRestore();
  });

  it('limits how many sessions one caller can ask for', async () => {
    // A refused key is not retried, so this stays quick.
    const refuse = (async () => new Response('{}', { status: 401 })) as typeof fetch;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let i = 0; i < SESSIONS_PER_MINUTE; i++) expect((await run({ action: 'session', wallet: ME }, { fetchImpl: refuse })).status).not.toBe(429);
    expect((await run({ action: 'session', wallet: ME })).status).toBe(429);
    quiet.mockRestore();
  });

  it('names the page host, and none for a local page', () => {
    expect(referrerHost('https://aretiafinance.com')).toBe('aretiafinance.com');
    expect(referrerHost('http://localhost:4321')).toBeUndefined();
  });
});
