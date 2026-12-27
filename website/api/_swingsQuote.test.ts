import { beforeEach, describe, expect, it } from 'vitest';
import { handleQuote, publicTransaction, type QuoteInput } from './_swingsQuote';
import { resetRateLimit } from './_rpcProxy';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TAKER = '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9';
const noNetwork = (async () => {
  throw new Error('no network in unit tests');
}) as unknown as typeof fetch;
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  method: 'GET',
  query: { chain: 'solana', from: SOL, to: USDC, amount: '1000000000', taker: TAKER },
  ip: '1.2.3.4',
  env: { SWINGS_PUBLIC_API: 'on' },
  fetchImpl: noNetwork,
  now: 1_000,
  ...over,
});

describe('public quote API', () => {
  beforeEach(() => resetRateLimit());

  it('is off unless the operator switches it on, and answers cross-origin preflights without doing work', async () => {
    const off = await handleQuote(input({ env: {} }));
    expect(off.status).toBe(503);
    expect(JSON.parse(off.body).error).toBe('not-enabled');
    const pre = await handleQuote(input({ method: 'OPTIONS' }));
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe('*');
    expect((await handleQuote(input({ method: 'POST' }))).status).toBe(405);
  });

  it('rejects bad input with a clear 400 and never reaches the network', async () => {
    const bad = async (query: Record<string, string | undefined>) => handleQuote(input({ query: { chain: 'solana', from: SOL, to: USDC, amount: '1000', taker: TAKER, ...query } }));
    for (const q of [{ chain: 'moon' }, { from: 'nope' }, { to: undefined }, { taker: 'x' }, { amount: '0' }, { amount: '-5' }, { amount: '1.5' }, { amount: '9'.repeat(41) }, { slippageBps: '5000' }, { slippageBps: 'x' }, { integrator: 'Bad Name!' }]) {
      const out = await bad(q as Record<string, string | undefined>);
      expect(out.status, JSON.stringify(q)).toBe(400);
      expect(JSON.parse(out.body).error).toBe('invalid');
    }
  });

  it('follows the operator list for EVM chains, like the wallet (all on unless narrowed)', async () => {
    const q = { chain: 'base', from: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', to: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amount: '1000', taker: '0x' + '1'.repeat(40) };
    const out = await handleQuote(input({ query: q, env: { SWINGS_PUBLIC_API: 'on', SWINGS_EVM_CHAINS: 'none' } }));
    expect(out.status).toBe(403);
    expect(JSON.parse(out.body).error).toBe('not-enabled');
  });

  it('reports a provider that cannot answer as a 502 without leaking internals', async () => {
    const out = await handleQuote(input());
    expect(out.status).toBe(502);
    expect(out.body).not.toContain('no network');
  });

  it('is rate limited per caller', async () => {
    let last = 0;
    // A request with a bad chain counts like any other but stops before a quote is worked out: 125 real ones took up to a minute on a busy machine.
    for (let i = 0; i < 125; i++) last = (await handleQuote(input({ query: { chain: 'moon' } }))).status;
    expect(last).toBe(429);
    expect((await handleQuote(input({ ip: '9.9.9.9' }))).status).not.toBe(429);
  });
});

describe('I-20: the public EVM transaction carries every step', () => {
  it('includes the Permit2 approval of a Uniswap V4 route, between the token approval and the swap', () => {
    const approval = { tx: { from: '0x1', to: '0x2', data: '0x095ea7b3' } };
    const permit2 = { tx: { from: '0x1', to: '0x000000000022d473030f116ddee9f6b43ac78ba3', data: '0x87517c45' } };
    const swap = { from: '0x1', to: '0x3', data: '0x' };
    const out = publicTransaction('evm', { chainId: 8453, taker: '0x1', approval, permit2, swap });
    expect(Object.keys(out)).toEqual(['chainId', 'approval', 'permit2', 'swap']);
    expect(out.permit2).toEqual(permit2);
    expect(publicTransaction('evm', { chainId: 1, approval: null, swap }).permit2).toBeNull();
  });
});
