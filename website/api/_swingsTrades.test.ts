import { beforeEach, describe, expect, it, vi } from 'vitest';

const miTrades = vi.fn();
vi.mock('./_marketIndexer.js', () => ({ miTrades: (...args: unknown[]) => miTrades(...args) }));

const { resetRateLimit } = await import('./_rpcProxy.js');
const { handleTrades, resetTradesCache } = await import('./_swingsTrades.js');

const POOL = '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae';
const input = (query: Record<string, string>, fetchImpl: typeof fetch) => ({ method: 'GET', origin: null, authorization: null, ip: '3.3.3.3', query, env: {}, fetchImpl, now: 1_000_000 });
const ROW = { t: 1, kind: 'buy', usd: 5, tokenAmount: 2, quoteAmount: 3, priceUsd: 2.5, trader: '0xabc', tx: '0xdef' };

describe('trades come only from Aretia\'s own index', () => {
  beforeEach(() => {
    resetRateLimit();
    resetTradesCache(0);
    miTrades.mockReset();
  });

  it('answers from the index and never asks GeckoTerminal', async () => {
    miTrades.mockResolvedValue([ROW]);
    const f = vi.fn() as unknown as typeof fetch;
    const out = await handleTrades(input({ chain: 'bnb', pool: POOL }, f));
    expect(JSON.parse(out.body).trades).toEqual([ROW]);
    expect(f).not.toHaveBeenCalled();
  });

  it('is an empty table when the index has nothing for the pool', async () => {
    miTrades.mockResolvedValue(null);
    const f = vi.fn() as unknown as typeof fetch;
    const out = await handleTrades(input({ chain: 'bnb', pool: POOL }, f));
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body).trades).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses a malformed request', async () => {
    expect((await handleTrades(input({ chain: 'nope', pool: POOL }, vi.fn() as never))).status).toBe(400);
  });
});
