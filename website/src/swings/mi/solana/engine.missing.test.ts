import { describe, expect, it } from 'vitest';
import { chainConfig } from '../chains.js';
import { solanaSpecById } from '../dexes.js';
import { DEFAULT_RULES } from '../lifecycle.js';
import { RpcError, type Read } from '../rpc.js';
import { InMemoryMiStore } from '../store.js';
import type { MiPool } from '../types.js';
import { followPool, pastGrace, readTx, signaturesFor, stackOrigin, TX_ATTEMPTS, TX_GRACE_SECONDS } from './engine.js';

const SIG = (n: number) => String(n).padStart(88, '1');
const NOW = 1_800_000_000_000;
const report = () => ({ adapterId: 'x', ok: true, skipped: null, head: null, safeHead: null, fromBlock: null, toBlock: null, lagBlocks: null, creations: 0, poolsNew: 0, tokensNew: 0, swapsSeen: 0, tradesNew: 0, skippedLogs: 0, reorg: null, error: null, durationMs: 0 });

describe('a transaction a node says it cannot find', () => {
  it('is asked again, and returned when a later node has it', async () => {
    let n = 0;
    const rpc: Read = async () => {
      if (++n < 3) throw new RpcError(`Transaction ${SIG(1)} not found`, 'node-error');
      return { slot: 5 };
    };
    expect(await readTx(rpc, SIG(1))).toEqual({ slot: 5 });
    expect(n).toBe(3);
  });

  it('is null (not an exception) after the attempts, whether the node errors or answers null', async () => {
    let n = 0;
    expect(await readTx(async () => (++n, null), SIG(1))).toBeNull();
    expect(n).toBe(TX_ATTEMPTS);
    expect(await readTx(async () => { throw new RpcError('Transaction not found', 'node-error'); }, SIG(1))).toBeNull();
  });

  it('still fails the run for a real outage, so an outage is never mistaken for a missing transaction', async () => {
    await expect(readTx(async () => { throw new RpcError('every node is down', 'transport'); }, SIG(1))).rejects.toThrow('every node is down');
    // A "Transaction … not found" is a missing transaction even when it arrives filed as a transport error or as a plain Error.
    expect(await readTx(async () => { throw new RpcError(`Transaction ${SIG(1)} not found`, 'transport'); }, SIG(1))).toBeNull();
    expect(await readTx(async () => { throw new Error(`Transaction ${SIG(1)} not found`); }, SIG(1))).toBeNull();
    await expect(readTx(async () => { throw new RpcError('Method not found', 'transport'); }, SIG(1))).rejects.toThrow('Method not found');
    await expect(readTx(async () => { throw new RpcError('invalid params', 'node-error'); }, SIG(1))).rejects.toThrow('invalid params');
  });

  it('is skipped only once the signature is old', () => {
    expect(pastGrace(NOW, NOW / 1000 - 60)).toBe(false);
    expect(pastGrace(NOW, NOW / 1000 - TX_GRACE_SECONDS - 1)).toBe(true);
    expect(pastGrace(NOW, null)).toBe(false);
  });
});

describe('a pool whose signature list holds a transaction no node returns', () => {
  const spec = solanaSpecById('raydium-amm-v4-solana')!;
  const pool = { key: 'solana:P', address: 'P', base: 'B', quote: 'Q', baseDecimals: 6, quoteDecimals: 9, baseVault: 'BV', quoteVault: 'QV' } as unknown as MiPool;
  const run = async (blockTime: number) => {
    const store = new InMemoryMiStore();
    const rpc: Read = async (method) => {
      if (method === 'getSignaturesForAddress') return [{ signature: SIG(9), slot: 10, blockTime, err: null }];
      throw new RpcError(`Transaction ${SIG(9)} not found`, 'node-error');
    };
    const d = { spec, chain: chainConfig('solana'), rpc, store, rules: DEFAULT_RULES, now: () => NOW };
    const got = await followPool(d, pool, report());
    return { got, cp: await store.getCheckpoint(`${spec.id}|P`) };
  };

  it('waits for a young one: its cursor does not move past it', async () => {
    const { got, cp } = await run(NOW / 1000 - 120);
    expect(got.unavailable).toBe(1);
    expect(got.skipped).toEqual([]);
    expect(cp?.blockHash).toBe('');
  });

  it('skips an old one, records it, and moves the cursor on', async () => {
    const { got, cp } = await run(NOW / 1000 - 7200);
    expect(got.unavailable).toBe(0);
    expect(got.skipped).toEqual([{ signature: SIG(9), pool: 'P' }]);
    expect(cp?.blockHash).toBe(SIG(9));
  });
});

describe('stackOrigin', () => {
  it('names the first two code lines of an error, without folders', () => {
    const e = new Error('x');
    e.stack = ['Error: x', '    at readTx (C:\\app\\src\\engine.ts:102:25)', '    at async followPool (/app/worker.mjs:9:3)', '    at third (/a.ts:1:1)'].join('\n');
    expect(stackOrigin(e)).toBe('readTx (engine.ts:102:25) < async followPool (worker.mjs:9:3)');
  });
});

describe('signaturesFor', () => {
  it('repeats the read without `until` when the nodes do not know that signature, and fails on anything else', async () => {
    const calls: Record<string, unknown>[] = [];
    const rpc = (async (_m: string, p: unknown[]) => {
      const params = p[1] as Record<string, unknown>;
      calls.push(params);
      if (params.until) throw new RpcError(`Transaction ${SIG(7)} not found`, 'node-error');
      return [{ signature: SIG(8), slot: 1, err: null }];
    }) as unknown as Read;
    const got = await signaturesFor(rpc, 'addr', { limit: 5, until: SIG(7) });
    expect(got).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ limit: 5 });
    const down = (async () => { throw new RpcError('every node is down', 'transport'); }) as unknown as Read;
    await expect(signaturesFor(down, 'addr', { limit: 5, until: SIG(7) })).rejects.toThrow('every node is down');
    await expect(signaturesFor(rpc, 'addr', { limit: 5, until: SIG(7), before: SIG(1) }).then(() => 'ok')).resolves.toBe('ok');
  });

  it('reads the newest window when the page position (`before`) is the signature the nodes do not know', async () => {
    const calls: Record<string, unknown>[] = [];
    const rpc = (async (_m: string, p: unknown[]) => {
      const params = p[1] as Record<string, unknown>;
      calls.push(params);
      if (params.before || params.until) throw new RpcError(`Transaction ${SIG(1)} not found`, 'node-error');
      return [{ signature: SIG(8), slot: 1, err: null }];
    }) as unknown as Read;
    expect(await signaturesFor(rpc, 'addr', { limit: 5, until: SIG(7), before: SIG(1) })).toHaveLength(1);
    expect(calls.map((c) => Object.keys(c).sort().join())).toEqual(['before,limit,until', 'before,limit', 'limit']);
    calls.length = 0;
    expect(await signaturesFor(rpc, 'addr', { limit: 5, before: SIG(1) })).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });
});

describe('a busy pool whose node refuses partway', () => {
  const spec = solanaSpecById('raydium-amm-v4-solana')!;
  const pool = { key: 'solana:P', address: 'P', base: 'B', quote: 'Q', baseDecimals: 6, quoteDecimals: 9, baseVault: 'BV', quoteVault: 'QV' } as unknown as MiPool;
  it('keeps going past the refusal (marking the rest unavailable) once something was read, and still fails when nothing was', async () => {
    const sigs = Array.from({ length: 12 }, (_, k) => ({ signature: SIG(k + 1), slot: 100 - k, blockTime: NOW / 1000, err: null }));
    let reads = 0;
    const rpc = (limit: number): Read => async (method) => {
      if (method === 'getSignaturesForAddress') return sigs;
      if (++reads > limit) throw new RpcError('429 Too many requests', 'transport');
      return null;
    };
    const d = (r: Read) => ({ spec, chain: chainConfig('solana'), rpc: r, store: new InMemoryMiStore(), rules: DEFAULT_RULES, now: () => NOW });
    const got = await followPool(d(rpc(4 * TX_ATTEMPTS)), pool, report());
    expect(got.unavailable).toBe(12);
    reads = 0;
    await expect(followPool(d(rpc(0)), pool, report())).rejects.toThrow('429');
  });
});
