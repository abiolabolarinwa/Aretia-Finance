import { describe, expect, it } from 'vitest';
import { MAX_BATCH, MAX_CONCURRENT_PER_NODE, publicRead } from './evmSession.js';

/** A fetch that answers every request after a short wait, and remembers how many were in flight at once. */
function slowFetch() {
  const stats = { active: 0, peak: 0, calls: 0 };
  const impl = (async (_u: string, init: RequestInit) => {
    stats.calls++;
    const sent = JSON.parse(String(init.body)) as { id: number } | { id: number }[];
    stats.active++;
    stats.peak = Math.max(stats.peak, stats.active);
    await new Promise((r) => setTimeout(r, 15));
    stats.active--;
    const one = (r: { id: number }) => ({ jsonrpc: '2.0', id: r.id, result: '0x1' });
    return new Response(JSON.stringify(Array.isArray(sent) ? sent.map(one) : one(sent)), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, stats };
}

describe('reading a public node', () => {
  it('sends reads asked together as one request, in bundles of at most MAX_BATCH', async () => {
    const { impl, stats } = slowFetch();
    // Two readers for the same chain, as two parts of the page would have: they share the bundles.
    const a = publicRead('robinhood', impl);
    const b = publicRead('robinhood', impl);
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b)('eth_chainId', [])));
    expect(answers.every((x) => x === '0x1')).toBe(true);
    expect(stats.calls).toBe(1);
    expect(await Promise.all(Array.from({ length: MAX_BATCH * 2 + 1 }, () => a('eth_chainId', [])))).toHaveLength(MAX_BATCH * 2 + 1);
    expect(stats.calls).toBe(4);
  });

  it('never has more than a few requests in flight to one node, however many are asked for over time', async () => {
    const { impl, stats } = slowFetch();
    const a = publicRead('robinhood', impl);
    await Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((r) => setTimeout(r, i * 6)).then(() => a('eth_chainId', []))));
    expect(stats.peak).toBeLessThanOrEqual(MAX_CONCURRENT_PER_NODE);
  });

  it('keeps a read the node rejected apart from the others in its bundle', async () => {
    const node = (async (_u: string, init: RequestInit) => {
      const sent = JSON.parse(String(init.body)) as { id: number; method: string }[];
      return new Response(JSON.stringify(sent.map((r) => (r.method === 'eth_call' ? { jsonrpc: '2.0', id: r.id, error: { message: 'execution reverted' } } : { jsonrpc: '2.0', id: r.id, result: '0x5' }))), { status: 200 });
    }) as unknown as typeof fetch;
    const read = publicRead('bnb', node);
    const [ok, bad] = await Promise.allSettled([read('eth_blockNumber', []), read('eth_call', [{}, 'latest'])]);
    expect(ok).toEqual({ status: 'fulfilled', value: '0x5' });
    expect(bad.status === 'rejected' && String(bad.reason)).toMatch(/reverted/);
  });

  it('keeps nodes apart: each node gets its own bundle', async () => {
    const { impl, stats } = slowFetch();
    const robinhood = publicRead('robinhood', impl);
    const base = publicRead('base', impl);
    await Promise.all([...Array.from({ length: 6 }, () => robinhood('eth_chainId', [])), ...Array.from({ length: 6 }, () => base('eth_chainId', []))]);
    expect(stats.calls).toBe(2);
    expect(stats.peak).toBe(2);
  });

  it('still frees its place when a read fails, so later reads are not stuck', async () => {
    let n = 0;
    const flaky = (async () => {
      n++;
      // Four reads: one bundle, then each read tried alone on the main node and its backup: nine refusals.
      if (n <= 9) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x2' }), { status: 200 });
    }) as unknown as typeof fetch;
    const read = publicRead('robinhood', flaky);
    const first = await Promise.allSettled(Array.from({ length: 4 }, () => read('eth_chainId', [])));
    expect(first.every((r) => r.status === 'rejected')).toBe(true);
    expect(await read('eth_chainId', [])).toBe('0x2');
  });
});
