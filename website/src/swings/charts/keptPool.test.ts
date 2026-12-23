import { describe, expect, it, vi } from 'vitest';
import { KeptPoolFinder, KEPT_POOLS_KEY } from './keptPool';
import type { PoolInfo } from './pool';

const info = (pool: string): PoolInfo => ({ network: 'solana', pool, poolName: 'X / SOL', priceUsd: 1, change24h: null, volume24hUsd: null, liquidityUsd: null, trades24h: null });
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe('KeptPoolFinder', () => {
  it('asks the first time, then answers from the device at once and keeps the newest answer', async () => {
    const store = mem();
    const inner = { find: vi.fn().mockResolvedValueOnce(info('p1')).mockResolvedValueOnce(info('p2')) };
    const f = new KeptPoolFinder(inner, store, () => 1000);
    expect((await f.find('solana', 'tok')).pool).toBe('p1');
    expect((await f.find('solana', 'tok')).pool).toBe('p1');
    await Promise.resolve();
    await Promise.resolve();
    expect(JSON.parse(store.m.get(KEPT_POOLS_KEY)!)['solana:tok'].info.pool).toBe('p2');
  });
  it('a fresh ask and an old entry go to the lookup', async () => {
    const store = mem();
    let t = 0;
    const inner = { find: vi.fn().mockResolvedValueOnce(info('p1')).mockResolvedValueOnce(info('p2')).mockResolvedValueOnce(info('p3')) };
    const f = new KeptPoolFinder(inner, store, () => t);
    await f.find('solana', 'tok');
    expect((await f.find('solana', 'tok', undefined, true)).pool).toBe('p2');
    t = 8 * 86_400_000;
    expect((await f.find('solana', 'tok')).pool).toBe('p3');
  });
  it('a failed lookup with a kept pool still opens it', async () => {
    const store = mem();
    const inner = { find: vi.fn().mockResolvedValueOnce(info('p1')).mockRejectedValueOnce(new Error('busy')) };
    const f = new KeptPoolFinder(inner, store, () => 5);
    await f.find('solana', 'tok');
    expect((await f.find('solana', 'tok')).pool).toBe('p1');
  });
});
