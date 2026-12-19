import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePoolFind, resetPoolFindCache } from './_swingsPoolFind.js';
import { resetPairsCache } from './_swingsMarketPairs.js';

const TOKEN = '0xa314a620827b87a08ec21941ada465066585b5b8';
const env = { APP_ENV: 'production', ALLOWED_ORIGINS: 'https://aretiafinance.com', MI_DATA_URL: 'https://mi.test', MI_DATA_SERVICE_ROLE_KEY: 'k' } as never;
const input = (path: string, fetchImpl: typeof fetch, now = 1_000_000, ip = '1.1.1.1') => ({ method: 'GET', origin: 'https://aretiafinance.com', ip, query: { path }, body: null, env, fetchImpl, now }) as never;

const index = (): typeof fetch =>
  vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes('mi_pools')) return Response.json([{ key: 'k', chain: 'ethereum', address: '0xpool', adapter_id: 'x', dex: 'uniswap', base: TOKEN, quote: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', base_decimals: 18, created_at: 1, last_trade_at: 999_000, liquidity_usd: 5000, vol24_usd: 10, p_usd: 1.5, rp: null, chg: { m5: 0, h1: 0, h6: 0, h24: 0 }, buys: { m5: 0, h1: 0, h6: 0, h24: 1 }, sells: { m5: 0, h1: 0, h6: 0, h24: 1 }, vol: { m5: 0, h1: 0, h6: 0, h24: 10 }, ro: false }]);
    if (u.includes('mi_tokens')) return Response.json([]);
    return new Response('unexpected', { status: 500 });
  }) as unknown as typeof fetch;

describe('the pool lookup on our server', () => {
  beforeEach(() => {
    resetPoolFindCache();
    resetPairsCache();
  });

  it('answers from our own index in DexScreener\'s shape, and never asks DexScreener', async () => {
    const f = index();
    const out = await handlePoolFind(input(`tokens/v1/ethereum/${TOKEN}`, f));
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body)[0]).toMatchObject({ pairAddress: '0xpool', baseToken: { address: TOKEN }, priceUsd: '1.5' });
    const urls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('dexscreener'))).toBe(false);
  });

  it('refuses a malformed path', async () => {
    expect((await handlePoolFind(input('tokens/v1/ethereum/nope', index()))).status).toBe(400);
  });
});
