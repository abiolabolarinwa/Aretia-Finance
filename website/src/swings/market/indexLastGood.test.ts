import { beforeEach, describe, expect, it } from 'vitest';
import { forgetKeptIndexPages, indexPageOrLastGood, type IndexPage, type IndexRequest } from './pagedList.js';
import type { MarketRow } from './types.js';

const req: IndexRequest = { kind: 'liquidity', chain: 'ethereum', window: 'h24', page: 1, size: 100, minLiquidityUsd: 0 };
const page = (n: number): IndexPage => ({ rows: Array.from({ length: n }, (_, i) => ({ chain: 'ethereum', address: `0x${i}` }) as unknown as MarketRow), total: n, page: 1, size: 100, pages: 1, note: '' });
function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('indexPageOrLastGood', () => {
  beforeEach(() => forgetKeptIndexPages());

  it('passes a good answer through', async () => {
    expect((await indexPageOrLastGood(req, async () => page(3), null))?.rows).toHaveLength(3);
  });

  it('shows the last good list when the index times out, instead of an empty column', async () => {
    const store = memStore();
    await indexPageOrLastGood(req, async () => page(5), store);
    expect((await indexPageOrLastGood(req, async () => null, store))?.rows).toHaveLength(5);
  });

  it('keeps it across a reload (from storage)', async () => {
    const store = memStore();
    await indexPageOrLastGood(req, async () => page(4), store);
    forgetKeptIndexPages();
    expect((await indexPageOrLastGood(req, async () => null, store))?.rows).toHaveLength(4);
  });

  it('drops a copy older than a day, and never mixes lists', async () => {
    const store = memStore();
    let t = 0;
    await indexPageOrLastGood(req, async () => page(2), store, () => t);
    expect(await indexPageOrLastGood({ ...req, chain: 'bnb' }, async () => null, store, () => t)).toBeNull();
    t = 25 * 3_600_000;
    expect(await indexPageOrLastGood(req, async () => null, store, () => t)).toBeNull();
  });
});
