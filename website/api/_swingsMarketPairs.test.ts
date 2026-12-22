import { describe, expect, it } from 'vitest';
import { handleMarketPairs, resetPairsCache } from './_swingsMarketPairs.js';

const BNB_USDT = '0x55d398326f99059ff775485246999027b3197955';
const UNKNOWN = '0x1111111111111111111111111111111111111111';

describe('prices for the coins pools are priced in', () => {
  it('answers a dollar for USDT on BNB Chain, which is never a pool’s first token, and nothing for an unknown token', async () => {
    resetPairsCache();
    const fetchImpl = (async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const out = await handleMarketPairs({ query: { src: 'pairs', chain: 'bsc', addresses: `${BNB_USDT},${UNKNOWN}` }, env: { MI_DATA_URL: 'https://data.example', MI_DATA_SERVICE_ROLE_KEY: 'k' }, fetchImpl, now: Date.now(), ip: '9.9.9.9' } as never);
    expect(out.status).toBe(200);
    const pairs = JSON.parse(out.body) as { baseToken: { address: string }; priceUsd: string }[];
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ baseToken: { address: BNB_USDT }, priceUsd: '1' });
  });
});
