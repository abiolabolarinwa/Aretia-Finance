import { describe, expect, it } from 'vitest';
import { fetchGeckoPools, fetchPools } from './markets';

const T = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const pool = { data: [{ attributes: { address: 'Pool1', base_token_price_usd: '1.5', price_change_percentage: { h24: '4.2' }, volume_usd: { h24: '1000' }, reserve_in_usd: '50000', market_cap_usd: null, fdv_usd: '900000' }, relationships: { base_token: { data: { id: `solana_${T}` } }, quote_token: { data: { id: `solana_${USDC}` } }, dex: { data: { id: 'raydium' } } } }] };

describe('Launch Box prices from GeckoTerminal', () => {
  it('reads a pool in the same shape as DexScreener', async () => {
    const f = (async () => new Response(JSON.stringify(pool))) as typeof fetch;
    const m = await fetchGeckoPools(f, 'solana', [T]);
    expect(m.get(T)).toMatchObject({ priceUsd: 1.5, change24h: 4.2, volume24hUsd: 1000, pool: { dex: 'raydium', address: 'Pool1' } });
  });

  it('is asked when DexScreener refuses', async () => {
    const f = (async (u: string) => (String(u).includes('dexscreener') ? new Response('no', { status: 403 }) : new Response(JSON.stringify(pool)))) as typeof fetch;
    expect((await fetchPools(f, 'solana', [T])).get(T)?.priceUsd).toBe(1.5);
  });

  it('a token with no pool is not a failure; both sources down is', async () => {
    const none = (async (u: string) => (String(u).includes('dexscreener') ? new Response('', { status: 429 }) : new Response('', { status: 404 }))) as typeof fetch;
    expect((await fetchPools(none, 'solana', [T])).size).toBe(0);
    const down = (async () => new Response('', { status: 500 })) as typeof fetch;
    await expect(fetchPools(down, 'solana', [T])).rejects.toThrow();
  });
});
