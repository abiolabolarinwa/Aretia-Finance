import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePoolFind, resetPoolFindCache } from './_swingsPoolFind.js';

const TOKEN = '0xa314a620827b87a08ec21941ada465066585b5b8';
const env = { APP_ENV: 'production', ALLOWED_ORIGINS: 'https://aretiafinance.com' } as never;
const input = (path: string, fetchImpl: typeof fetch, now = 1_000_000, ip = '1.1.1.1') => ({ method: 'GET', origin: 'https://aretiafinance.com', ip, query: { path }, body: null, env, fetchImpl, now }) as never;

describe('the pool lookup on our server', () => {
  beforeEach(() => resetPoolFindCache());

  it('asks DexScreener once and shares the answer for 30 seconds', async () => {
    const f = vi.fn(async () => new Response('[{"pairAddress":"0xpool"}]', { status: 200 }));
    const a = await handlePoolFind(input(`tokens/v1/ethereum/${TOKEN}`, f as never));
    const b = await handlePoolFind(input(`tokens/v1/ethereum/${TOKEN}`, f as never, 1_010_000, '2.2.2.2'));
    expect(a.status).toBe(200);
    expect(b.body).toBe(a.body);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe(`https://api.dexscreener.com/tokens/v1/ethereum/${TOKEN}`);
  });

  it('serves a recent answer when DexScreener fails, and 502 when it has none', async () => {
    const good = vi.fn(async () => new Response('[]', { status: 200 }));
    await handlePoolFind(input(`tokens/v1/ethereum/${TOKEN}`, good as never));
    const bad = vi.fn(async () => new Response('busy', { status: 429 }));
    expect((await handlePoolFind(input(`tokens/v1/ethereum/${TOKEN}`, bad as never, 1_100_000))).status).toBe(200);
    expect((await handlePoolFind(input(`tokens/v1/bsc/${TOKEN}`, bad as never, 1_100_000))).status).toBe(502);
  });

  it('refuses unknown chains, bad addresses and other paths', async () => {
    const f = vi.fn();
    for (const p of [`tokens/v1/mars/${TOKEN}`, 'tokens/v1/ethereum/0x12', `latest/dex/search?q=${TOKEN}`, '']) expect((await handlePoolFind(input(p, f as never))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});
