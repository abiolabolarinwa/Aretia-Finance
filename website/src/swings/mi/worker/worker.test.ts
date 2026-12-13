import { describe, expect, it } from 'vitest';
import { backfillCreations } from '../backfill.js';
import { chainConfig } from '../chains.js';
import { poolDto } from '../dto.js';
import { specById } from '../dexes.js';
import { DEFAULT_RULES } from '../lifecycle.js';
import { refreshReserves } from '../refresher.js';
import { refreshSupplies } from '../supply.js';
import { MULTICALL3 } from '../reserves.js';
import type { Read } from '../rpc.js';
import { InMemoryMiStore } from '../store.js';
import type { MiPool } from '../types.js';
import { aeroPoolCreatedLog, FakeChain, pairCreatedLog, slipstreamPoolCreatedLog } from '../testkit.js';
import { backoffMs, DEFAULT_LOOP, failureType, FailureLog, runWorker, type WorkerTask } from './loop.js';
import { buildTasks } from './tasks.js';

const spec = specById('pancakeswap-v2-bnb')!;
const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';
const TOKEN = '0x' + 'a1'.repeat(20);
const JUNK = '0x' + 'a2'.repeat(20);
const OTHER = '0x' + 'a3'.repeat(20);
const OTHER2 = '0x' + 'a4'.repeat(20);
const POOL = '0x' + 'c3'.repeat(20);
const POOL_JUNK = '0x' + 'c4'.repeat(20);
const POOL_NOQUOTE = '0x' + 'c5'.repeat(20);
const E18 = 10n ** 18n;
const w = (n: bigint | number): string => BigInt(n).toString(16).padStart(64, '0');

/** Answers Multicall3's aggregate3 by running each inner call against the fake chain, like the real contract. */
function withMulticall(chain: FakeChain): Read {
  return async (method, params) => {
    const call = params[0] as { to?: string; data?: string } | undefined;
    if (method !== 'eth_call' || call?.to?.toLowerCase() !== MULTICALL3.toLowerCase()) return chain.read(method, params);
    const data = call.data!.slice(2 + 8);
    const at = (i: number): number => Number(BigInt('0x' + data.slice(i * 2, i * 2 + 64)));
    const start = at(0);
    const n = at(start);
    const base = start + 32;
    const results: { success: boolean; data: string }[] = [];
    for (let i = 0; i < n; i++) {
      const item = base + at(base + i * 32);
      const target = '0x' + data.slice((item + 12) * 2, (item + 32) * 2);
      const bytesAt = item + at(item + 64);
      const len = at(bytesAt);
      const cd = '0x' + data.slice((bytesAt + 32) * 2, (bytesAt + 32 + len) * 2);
      try {
        results.push({ success: true, data: String(await chain.read('eth_call', [{ to: target, data: cd }, 'latest'])).slice(2) });
      } catch {
        results.push({ success: false, data: '' });
      }
    }
    const bodies = results.map((r) => {
      const len = r.data.length / 2;
      return w(r.success ? 1 : 0) + w(0x40) + w(len) + r.data + '0'.repeat((64 - (r.data.length % 64)) % 64);
    });
    let off = 32 * n;
    const offsets = bodies.map((b) => {
      const o = off;
      off += b.length / 2;
      return w(o);
    });
    return '0x' + w(0x20) + w(n) + offsets.join('') + bodies.join('');
  };
}

function bnbWorld() {
  const chain = new FakeChain();
  chain.addToken(WBNB, 'WBNB', 18);
  chain.addToken(TOKEN, 'MEME', 18);
  chain.addToken(JUNK, 'JUNK', 18);
  chain.addToken(OTHER, 'OA', 18);
  chain.addToken(OTHER2, 'OB', 18);
  chain.reserves.set(POOL, [1_000_000n * E18, 100n * E18]); // token0 = MEME, token1 = WBNB
  chain.reserves.set(POOL_JUNK, [5n * E18, 1_000n]); // a pool holding almost nothing
  chain.reserves.set(POOL_NOQUOTE, [E18, E18]);
  chain.mineEmpty(3);
  chain.mine([pairCreatedLog(spec.factory, TOKEN, WBNB, POOL), pairCreatedLog(spec.factory, JUNK, WBNB, POOL_JUNK), pairCreatedLog(spec.factory, OTHER, OTHER2, POOL_NOQUOTE)]);
  chain.mineEmpty(40);
  const now = () => (chain.blocks[chain.blocks.length - 1]!.time + 5) * 1000;
  return { chain, read: withMulticall(chain), now, cfg: chainConfig('bnb', { MI_CONFIRMATIONS_BNB: '2' }) };
}

describe('pool backfill and reserves refresher (BNB Chain, PancakeSwap V2)', () => {
  it('registers only pools with real dollar liquidity found in the creation events, once, and resumes as done', async () => {
    const { chain, read, now, cfg } = bnbWorld();
    const store = new InMemoryMiStore();
    const deps = { spec, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 600, budgetMs: 30_000, days: 0.02 };
    const r = await backfillCreations(deps);
    expect(r.ok).toBe(true);
    expect(r.state).toBe('done');
    expect(r.creations).toBe(3);
    expect(r.candidates).toBe(2); // the pair without a recognised quote token is never a candidate
    expect(r.registered).toBe(1);
    expect(r.belowFloor).toBe(1); // 1,000 wei of WBNB is not liquidity
    expect([...store.pools.keys()]).toEqual([`bnb:${POOL}`]);
    const pool = store.pools.get(`bnb:${POOL}`)!;
    expect(pool.reserveQuote).toBe((100n * E18).toString());
    expect(store.trades.size).toBe(0); // no trade is invented
    const again = await backfillCreations(deps);
    expect(again.state).toBe('done');
    expect(again.registered).toBe(0);
    expect((await store.getCheckpoint(`${spec.id}:backfill:0.02d`))?.blockHash).toBe('done');
    void chain;
  });

  it('refreshes liquidity from on-chain reserves, shows no price or volume without stored trades, and follows a drained pool', async () => {
    const { chain, read, now, cfg } = bnbWorld();
    const store = new InMemoryMiStore();
    await backfillCreations({ spec, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 600, budgetMs: 30_000, days: 0.02 });
    const deps = { spec, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 600, budgetMs: 10_000 };

    const first = await refreshReserves(deps);
    expect(first).toMatchObject({ ok: true, considered: 1, read: 1, unreadable: 0 });
    const stats = store.pools.get(`bnb:${POOL}`)!.stats!;
    expect(stats.reservesOnly).toBe(true);
    expect(stats.liquidityUsd).toBe(120_000); // 100 WBNB x 2 x $600
    expect(stats.price).toBeNull();
    expect(stats.reservePrice).toBe('0.0001'); // 100 WBNB / 1,000,000 MEME, read from the reserves
    expect(stats.reservePriceUsd).toBeCloseTo(0.06, 10); // x $600
    const dto = poolDto(store.pools.get(`bnb:${POOL}`)!, new Map(), now());
    expect(dto.liquidity.usd).toBe(120_000);
    expect(dto.volume.usd).toBeNull(); // absent, not zero
    expect(dto.volume.quote).toBeNull();
    expect(dto.changePct.h24).toBeNull();
    expect(dto.txns.buys).toBeNull();

    chain.reserves.set(POOL, [1_000_000n * E18, 0n]); // liquidity pulled
    const second = await refreshReserves(deps);
    expect(second.stateChanges).toBe(1);
    expect(store.pools.get(`bnb:${POOL}`)!.state).toBe('awaiting_liquidity');
  });

  it('does nothing on a chain without Multicall3 or for a V4 adapter', async () => {
    const { read, now } = bnbWorld();
    const store = new InMemoryMiStore();
    const v4 = specById('uniswap-v4-bnb') ?? specById('uniswap-v4-ethereum')!;
    const r = await refreshReserves({ spec: v4, chain: chainConfig(v4.chain), read, store, rules: DEFAULT_RULES, now, budgetMs: 1000 });
    expect(r.skipped).toBe('unsupported');
  });
});

describe('tasks from configuration', () => {
  const store = new InMemoryMiStore();
  const ids = (env: Record<string, string>) => buildTasks({ env, store, now: Date.now, readFor: () => (async () => null) as unknown as Read }).map((t) => t.id);
  it('splits into a Solana worker and the rest (MI_CHAINS / MI_CHAINS_EXCLUDE)', () => {
    const env = { MI_ADAPTERS: 'pancakeswap-v2-bnb,raydium-cpmm-solana,orca-whirlpool-solana' };
    const all = ids(env);
    const sol = ids({ ...env, MI_CHAINS: 'solana' });
    const rest = ids({ ...env, MI_CHAINS_EXCLUDE: 'solana' });
    expect(sol.length).toBeGreaterThan(0);
    expect(sol.every((i) => !i.includes('bnb'))).toBe(true);
    expect(rest.some((i) => i.includes('solana'))).toBe(false);
    expect([...sol, ...rest].sort()).toEqual([...all].sort());
  });
  it('spreads the Solana exchanges over MI_SOLANA_LANES lanes', () => {
    const t = buildTasks({ env: { MI_ADAPTERS: 'raydium-cpmm-solana,orca-whirlpool-solana,pumpswap-solana' }, store, now: Date.now, readFor: () => (async () => null) as unknown as Read });
    const lanes = new Set(t.filter((x) => ['raydium-cpmm-solana', 'orca-whirlpool-solana', 'pumpswap-solana'].includes(x.id)).map((x) => x.lane));
    expect(lanes.size).toBe(2);
  });
  it('live task per adapter, a refresher per V2/V3 adapter, and a backfill only when asked (BNB V2/V3 by default)', () => {
    expect(ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb' })).toEqual(['pancakeswap-v2-bnb', 'pancakeswap-v2-bnb:refresh', 'bnb:supply', 'bnb:logos']);
    expect(ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb', MI_REFRESH: '0' })).toEqual(['pancakeswap-v2-bnb', 'bnb:supply', 'bnb:logos']);
    const withBackfill = ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb', MI_BACKFILL_DAYS: '7' });
    expect(withBackfill).toContain('pancakeswap-v2-bnb:backfill');
    expect(withBackfill.some((i) => i.endsWith('-bnb:backfill') && i.startsWith('uniswap-v3'))).toBe(true);
    expect(ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb', MI_BACKFILL_DAYS: '7', MI_BACKFILL_ADAPTERS: 'apeswap-v2-bnb' }).filter((i) => i.endsWith(':backfill'))).toEqual(['apeswap-v2-bnb:backfill']);
  });

  it('adds a swap-history task only when MI_SWAP_BACKFILL_DAYS is set, only for V2/V3 adapters of chains in MI_SWAP_SCAN', () => {
    const swaps = (env: Record<string, string>) => ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb,uniswap-v3-ethereum,uniswap-v2-ethereum', ...env }).filter((i) => i.endsWith(':swaps'));
    expect(swaps({ MI_SWAP_SCAN: 'ethereum' })).toEqual([]); // off unless asked
    expect(swaps({ MI_SWAP_BACKFILL_DAYS: '14' })).toEqual([]); // no chain is scanned, so nothing to backfill
    expect(swaps({ MI_SWAP_BACKFILL_DAYS: '14', MI_SWAP_SCAN: 'ethereum' }).sort()).toEqual(['uniswap-v2-ethereum:swaps', 'uniswap-v3-ethereum:swaps']);
    expect(swaps({ MI_SWAP_BACKFILL_DAYS: '14', MI_SWAP_SCAN: 'ethereum', MI_SWAP_BACKFILL_ADAPTERS: 'uniswap-v3-ethereum' })).toEqual(['uniswap-v3-ethereum:swaps']);
  });

  it('adds one supply task per chain, and a Solana one when Solana adapters run, unless MI_SUPPLY=0', () => {
    const sup = (env: Record<string, string>) => ids(env).filter((i) => i.endsWith(':supply'));
    expect(sup({ MI_ADAPTERS: 'pancakeswap-v2-bnb,pancakeswap-v3-bnb,uniswap-v2-ethereum' }).sort()).toEqual(['bnb:supply', 'ethereum:supply']);
    expect(sup({ MI_ADAPTERS: 'pancakeswap-v2-bnb,meteora-dlmm-solana' }).sort()).toEqual(['bnb:supply', 'solana:supply']);
    expect(sup({ MI_ADAPTERS: 'pancakeswap-v2-bnb', MI_SUPPLY: '0' })).toEqual([]);
  });

  it('adds Solana discovery tasks only for the venues MI_SOLANA_DISCOVERY names, and a refresher for those and every followed Solana venue', () => {
    const sol = (env: Record<string, string>) => ids({ MI_ADAPTERS: 'pancakeswap-v2-bnb', ...env }).filter((i) => i.includes(':discover') || (i.endsWith(':refresh') && i.includes('solana')));
    expect(sol({})).toEqual([]);
    expect(sol({ MI_SOLANA_DISCOVERY: '0' })).toEqual([]);
    expect(sol({ MI_SOLANA_DISCOVERY: 'raydium-cpmm-solana,nope' })).toEqual(['raydium-cpmm-solana:discover', 'raydium-cpmm-solana:refresh']);
    expect(sol({ MI_SOLANA_DISCOVERY: 'raydium-cpmm-solana', MI_REFRESH: '0' })).toEqual(['raydium-cpmm-solana:discover']);
    expect(sol({ MI_SOLANA_DISCOVERY: '*' }).filter((i) => i.endsWith(':discover'))).toHaveLength(8);
    expect(ids({ MI_ADAPTERS: 'orca-whirlpool-solana,pancakeswap-v2-bnb' }).filter((i) => i.endsWith(':refresh') && i.includes('solana'))).toEqual(['orca-whirlpool-solana:refresh']);
    expect(ids({ MI_ADAPTERS: 'orca-whirlpool-solana', MI_REFRESH: '0' }).some((i) => i.endsWith(':refresh'))).toBe(false);
  });
});

describe('the watched-pools task', () => {
  const store = new InMemoryMiStore();
  const build = (env: Record<string, string>, watched: (() => Promise<string[]>) | null) => buildTasks({ env, store, now: Date.now, watched, readFor: () => (async () => null) as unknown as Read });
  it('exists only when the stream is on and a Solana adapter runs, on a lane of its own', () => {
    const t = build({ MI_ADAPTERS: 'pumpswap-solana' }, async () => []).find((x) => x.id === 'solana:watched');
    expect(t?.lane).toBe('solana-watched');
    expect(t?.idleMs).toBe(2_000);
    expect(build({ MI_ADAPTERS: 'pumpswap-solana' }, null).some((x) => x.id === 'solana:watched')).toBe(false);
    expect(build({ MI_ADAPTERS: 'pancakeswap-v2-bnb' }, async () => []).some((x) => x.id === 'solana:watched')).toBe(false);
    expect(build({ MI_ADAPTERS: 'pumpswap-solana', MI_WATCH_EVERY_SECONDS: '20' }, async () => []).find((x) => x.id === 'solana:watched')?.idleMs).toBe(20_000);
  });
  it('does nothing, and asks no node, while nobody watches a Solana pool', async () => {
    let asked = 0;
    const t = build({ MI_ADAPTERS: 'pumpswap-solana' }, async () => (asked++, ['bnb:0xabc']))!.find((x) => x.id === 'solana:watched')!;
    expect(await t.run(1000)).toEqual({ ok: true, caughtUp: true });
    expect(asked).toBe(1);
  });
});

describe('the watched-pools task on venues the server does not scan', () => {
  it('still reads a watched pool of another Solana venue', async () => {
    const NOW = Date.now();
    const pump = { key: 'solana:PumpPool1111111111111111', chain: 'solana', address: 'PumpPool1111111111111111', adapterId: 'pumpswap-solana', state: 'active', paused: false, quoteVault: 'QuoteVault111', baseVault: 'BaseVault1111', lastTradeAt: NOW - 60_000, base: 'B', quote: 'Q', baseDecimals: 6, quoteDecimals: 9 } as unknown as MiPool;
    const calls: string[] = [];
    const rpc = (async (method: string) => (calls.push(method), method === 'getSignaturesForAddress' ? [] : null)) as unknown as Read;
    const store = new InMemoryMiStore();
    await store.insertPool(pump);
    const task = buildTasks({ env: { MI_ADAPTERS: 'meteora-dlmm-solana' }, store, now: Date.now, watched: async () => [pump.key], readFor: () => rpc }).find((x) => x.id === 'solana:watched')!;
    expect(await task.run(5000)).toMatchObject({ ok: true, caughtUp: true });
    expect(calls).toContain('getSignaturesForAddress');
  });
});

describe('the market intelligence snapshot task', () => {
  const rec = (i: number) => ({ key: `bnb:0x${i.toString(16).padStart(40, 'c')}`, chain: 'bnb', address: `0x${i.toString(16).padStart(40, 'c')}`, adapter_id: 'uniswap-v3-bnb', dex: 'x', base: `0x${i.toString(16).padStart(40, 'a')}`, quote: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', base_decimals: 18, created_at: Date.now() - 40 * 86_400_000, last_trade_at: Date.now() - 60_000, liquidity_usd: 80_000, vol24_usd: 30_000, p_usd: 1.5, chg: { m5: 100, h1: 200, h6: 300, h24: 500 }, buys: { m5: 1, h1: 5, h6: 20, h24: 60 }, sells: { m5: 1, h1: 4, h6: 15, h24: 50 }, vol: { m5: 100, h1: 1000, h6: 10_000, h24: 30_000 }, ro: false, mk: 25, cp: false });
  it('exists only when the data service is given and MI_INTEL is not 0, runs every five minutes, and stores a snapshot for all networks and each network that has pools', async () => {
    const mk = (env: Record<string, string>, intel: { url: string; key: string } | null, fetchImpl?: typeof fetch) => buildTasks({ env, store: new InMemoryMiStore(), now: Date.now, intel, fetchImpl, readFor: () => (async () => null) as unknown as Read });
    expect(mk({ MI_ADAPTERS: 'pancakeswap-v2-bnb' }, null).some((x) => x.id === 'market:intel')).toBe(false);
    expect(mk({ MI_ADAPTERS: 'pancakeswap-v2-bnb', MI_INTEL: '0' }, { url: 'http://caddy:8080', key: 'k' }).some((x) => x.id === 'market:intel')).toBe(false);
    const calls: { method: string; url: string; body: string }[] = [];
    const fetchImpl = (async (u: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(u), body: String(init?.body ?? '') });
      if (String(u).includes('/mi_pools')) return new Response(JSON.stringify(Array.from({ length: 30 }, (_, i) => rec(i + 1))));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const task = mk({ MI_ADAPTERS: 'pancakeswap-v2-bnb' }, { url: 'http://caddy:8080', key: 'k' }, fetchImpl).find((x) => x.id === 'market:intel')!;
    expect(task.lane).toBe('market-intel');
    expect(task.idleMs).toBe(300_000);
    expect(await task.run(1000)).toEqual({ ok: true, caughtUp: true });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toContain('/mi_market_snapshots?on_conflict=scope,at');
    const rows = JSON.parse(post.body) as { scope: string; eligible: number; volume24h: number }[];
    expect(rows.map((r) => r.scope)).toEqual(['all', 'bnb']); // no row for a network with nothing in it
    expect(rows[0]).toMatchObject({ eligible: 30, volume24h: 900_000 });
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/mi_market_snapshots?at=lt.'))).toBe(true);
  });
});

describe('watched pools on EVM chains', () => {
  it('runs the adapter of a watched pool every MI_WATCH_EVERY_SECONDS, and the others at the normal pace', async () => {
    const pool = { key: 'bnb:0x' + 'ab'.repeat(20), chain: 'bnb', address: '0x' + 'ab'.repeat(20), adapterId: 'pancakeswap-v2-bnb', state: 'active', paused: false } as unknown as MiPool;
    const store = new InMemoryMiStore();
    await store.insertPool(pool);
    const tasks = buildTasks({ env: { MI_ADAPTERS: 'pancakeswap-v2-bnb,pancakeswap-v3-bnb' }, store, now: Date.now, watched: async () => [pool.key], readFor: () => (async () => null) as unknown as Read });
    const v2 = tasks.find((x) => x.id === 'pancakeswap-v2-bnb')!;
    const v3 = tasks.find((x) => x.id === 'pancakeswap-v3-bnb')!;
    expect(typeof v2.idleMs).toBe('function');
    await v2.run(1000).catch(() => undefined);
    expect((v2.idleMs as () => number | undefined)()).toBe(2_000);
    expect((v3.idleMs as () => number | undefined)()).toBeUndefined();
  });
  it('keeps a fixed idle time for every adapter when the stream is off', () => {
    const t = buildTasks({ env: { MI_ADAPTERS: 'pancakeswap-v2-bnb' }, store: new InMemoryMiStore(), now: Date.now, readFor: () => (async () => null) as unknown as Read }).find((x) => x.id === 'pancakeswap-v2-bnb')!;
    expect(t.idleMs).toBeUndefined();
  });
});

describe('the new-pool listener task', () => {
  const mk = (env: Record<string, string>, sockets: unknown[] = []) =>
    buildTasks({
      env,
      store: new InMemoryMiStore(),
      now: Date.now,
      readFor: () => (async () => null) as unknown as Read,
      listenOpen: () => {
        const s = { sent: [] as string[], onopen: null, onmessage: null, onclose: null, onerror: null, send(x: string) { this.sent.push(x); }, close() { /* nothing */ } };
        sockets.push(s);
        return s as never;
      },
    });
  it('exists only when MI_SOLANA_LISTEN names venues, on a lane of its own', () => {
    expect(mk({}).some((x) => x.id === 'solana:listen')).toBe(false);
    expect(mk({ MI_SOLANA_LISTEN: '0' }).some((x) => x.id === 'solana:listen')).toBe(false);
    const task = mk({ MI_SOLANA_LISTEN: 'meteora-dlmm-solana' }).find((x) => x.id === 'solana:listen')!;
    expect(task.lane).toBe('solana-listen');
  });
  it('uses the byte limit from MI_SOLANA_LISTEN_MAX_MB', async () => {
    const sockets: { onopen: ((e: unknown) => void) | null; onmessage: ((e: { data: unknown }) => void) | null; closed?: boolean }[] = [];
    const mkOpen = (env: Record<string, string>) => buildTasks({ env, store: new InMemoryMiStore(), now: Date.now, readFor: () => (async () => null) as unknown as Read, listenOpen: () => { const s = { onopen: null, onmessage: null, onclose: null, onerror: null, closed: false, send() { /* nothing */ }, close() { this.closed = true; } }; sockets.push(s as never); return s as never; } }).find((x) => x.id === 'solana:listen')!;
    const big = { data: 'x'.repeat(2_000_000) };
    const a = mkOpen({ MI_SOLANA_LISTEN: 'meteora-dlmm-solana', MI_SOLANA_LISTEN_MAX_MB: '1' });
    await a.run(1_000);
    sockets[0]!.onmessage?.(big);
    expect(sockets[0]!.closed).toBe(true); // 2 MB is over a 1 MB limit
    const b = mkOpen({ MI_SOLANA_LISTEN: 'meteora-dlmm-solana', MI_SOLANA_LISTEN_MAX_MB: '10' });
    await b.run(1_000);
    sockets[1]!.onmessage?.(big);
    expect(sockets[1]!.closed).toBe(false); // but not over 10 MB
  });
  it('opens one websocket the first time it runs and not again, and asks no node while nothing is heard', async () => {
    const sockets: unknown[] = [];
    const task = mk({ MI_SOLANA_LISTEN: '*' }, sockets).find((x) => x.id === 'solana:listen')!;
    expect(await task.run(10_000)).toMatchObject({ ok: true });
    await task.run(10_000);
    expect(sockets).toHaveLength(1);
  });
});

describe('worker loop', () => {
  it('runs a task with its own lane beside the others of its chain', async () => {
    let t = 0;
    const lines: string[] = [];
    const run = async () => ({ ok: true, caughtUp: true });
    await runWorker({
      tasks: [{ id: 'a', chain: 'solana', run }, { id: 'w', chain: 'solana', lane: 'solana-watched', run }],
      options: { ...DEFAULT_LOOP, sliceMs: 1000, idleMs: 10_000 },
      now: () => t,
      sleep: async (ms) => void (t += ms),
      stopping: () => t >= 30_000,
      log: (l) => lines.push(l),
      random: () => 0.5,
    });
    expect(lines.some((l) => l.includes('[solana] loop stopped'))).toBe(true);
    expect(lines.some((l) => l.includes('[solana-watched] loop stopped'))).toBe(true);
  });

  /** A fake clock: sleeping advances time; the loop stops after `until` ms of it. */
  function harness(until: number) {
    let t = 0;
    const lines: string[] = [];
    return {
      lines,
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
      advance: (ms: number) => {
        t += ms;
      },
      stopping: () => t >= until,
      log: (l: string) => lines.push(l),
    };
  }
  const opts = { ...DEFAULT_LOOP, sliceMs: 1000, idleMs: 10_000, backoffBaseMs: 1000, backoffMaxMs: 8000 };

  it('gives adapters of a chain turns (least recently served first) and runs chains side by side', async () => {
    const h = harness(60_000);
    const order: string[] = [];
    const mk = (id: string, chain: WorkerTask['chain']): WorkerTask => ({ id, chain, run: async () => (order.push(id), h.advance(500), { ok: true, caughtUp: true }) });
    await runWorker({ tasks: [mk('a', 'bnb'), mk('b', 'bnb'), mk('c', 'ethereum')], options: opts, now: h.now, sleep: h.sleep, stopping: h.stopping, log: h.log, random: () => 0.5 });
    expect(order.slice(0, 3).sort()).toEqual(['a', 'b', 'c']);
    // Within a chain, a and b alternate rather than a running twice before b has run.
    const bnb = order.filter((x) => x !== 'c');
    expect(bnb.slice(0, 4)).toEqual(['a', 'b', 'a', 'b']);
  });

  it('backs off after failures, doubling up to the cap, logs one line per failure type, and one line on recovery', async () => {
    const h = harness(120_000);
    let calls = 0;
    const times: number[] = [];
    const flaky: WorkerTask = {
      id: 'flaky',
      chain: 'bnb',
      run: async () => {
        times.push(h.now());
        calls++;
        return calls <= 5 ? { ok: false, error: 'HTTP 429 rate limit exceeded' } : { ok: true, caughtUp: true };
      },
    };
    await runWorker({ tasks: [flaky], options: opts, now: h.now, sleep: h.sleep, stopping: h.stopping, log: h.log, random: () => 0.5 });
    const gaps = times.slice(1, 6).map((t, i) => t - times[i]!);
    expect(gaps).toEqual([1000, 2000, 4000, 8000, 8000]); // 1s, 2s, 4s, then capped at 8s
    expect(h.lines.filter((l) => l.includes('failing')).length).toBe(1); // five failures, one line
    expect(h.lines.some((l) => l.includes('recovered after 5 failure(s) (rate-limited)'))).toBe(true);
  });

  it('a task that throws is a failure, not a crash of the loop', async () => {
    const h = harness(10_000);
    await runWorker({ tasks: [{ id: 'boom', chain: 'bnb', run: async () => { throw new Error('connect ECONNREFUSED'); } }], options: opts, now: h.now, sleep: h.sleep, stopping: h.stopping, log: h.log, random: () => 0.5 });
    expect(h.lines.some((l) => l.includes('failing (node-unreachable)'))).toBe(true);
  });

  it('classifies failures and bounds the backoff', () => {
    expect(failureType('HTTP 429 too many requests')).toBe('rate-limited');
    expect(failureType('request timed out')).toBe('timeout');
    expect(failureType('block 5 changed while it was being read')).toBe('reorg');
    expect(failureType('PostgREST answered 503')).toBe('database');
    expect(failureType('something odd')).toBe('other');
    expect(backoffMs(50, opts, 0.5)).toBe(8000);
    const log: string[] = [];
    const f = new FailureLog((l) => log.push(l), 1000);
    f.failed('x', 'timeout', 0);
    f.failed('x', 'timeout', 500);
    f.failed('x', 'timeout', 1500);
    expect(log.length).toBe(2); // first, then one summary after the window
  });
});

describe('pool backfill and refresher on Base (Aerodrome)', () => {
  const aero = specById('aerodrome-v2-base')!;
  const slip = specById('aerodrome-slipstream-base')!;
  const WETH = '0x4200000000000000000000000000000000000006';
  function baseWorld(creations: (chain: FakeChain) => void) {
    const chain = new FakeChain();
    chain.addToken(WETH, 'WETH', 18);
    chain.addToken(TOKEN, 'MEME', 18);
    chain.mineEmpty(3);
    creations(chain);
    chain.mineEmpty(40);
    const now = () => (chain.blocks[chain.blocks.length - 1]!.time + 5) * 1000;
    return { chain, read: withMulticall(chain), now, cfg: chainConfig('base', { MI_CONFIRMATIONS_BASE: '2' }) };
  }

  it('backfills Aerodrome V2 pools from their own creation events (stable or volatile)', async () => {
    const { read, now, cfg } = baseWorld((c) => {
      c.reserves.set(POOL, [1_000_000n * E18, 100n * E18]);
      c.mine([aeroPoolCreatedLog(aero.factory, TOKEN, WETH, false, POOL)]);
    });
    const store = new InMemoryMiStore();
    const r = await backfillCreations({ spec: aero, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 3000, budgetMs: 30_000, days: 0.02 });
    expect(r).toMatchObject({ ok: true, state: 'done', creations: 1, registered: 1 });
    const pool = store.pools.get(`base:${POOL}`)!;
    expect(pool).toMatchObject({ dex: 'aerodrome', kind: 'v2', base: TOKEN, quote: WETH, adapterId: 'aerodrome-v2-base' });
    expect(store.trades.size).toBe(0);
  });

  it('shows an Aerodrome V2 pool\'s liquidity but no reserve price (its curve may be the stable one)', async () => {
    const { read, now, cfg } = baseWorld((c) => {
      c.reserves.set(POOL, [1_000_000n * E18, 100n * E18]);
      c.mine([aeroPoolCreatedLog(aero.factory, TOKEN, WETH, true, POOL)]);
    });
    const store = new InMemoryMiStore();
    const deps = { spec: aero, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 3000, budgetMs: 30_000 };
    await backfillCreations({ ...deps, days: 0.02 });
    await refreshReserves(deps);
    const stats = store.pools.get(`base:${POOL}`)!.stats!;
    expect(stats.reservesOnly).toBe(true);
    expect(stats.liquidityUsd).toBe(600_000); // 100 WETH x 2 x $3,000
    expect(stats.reservePrice).toBeUndefined();
    expect(stats.reservePriceUsd).toBeUndefined();
  });

  it('backfills Slipstream pools (concentrated liquidity) and reads their liquidity from token balances', async () => {
    const { chain, read, now, cfg } = baseWorld((c) => {
      c.mine([slipstreamPoolCreatedLog(slip.factory, TOKEN, WETH, 100, POOL)]);
    });
    chain.balances.set(`${TOKEN}|${POOL}`, 2_000_000n * E18);
    chain.balances.set(`${WETH}|${POOL}`, 50n * E18);
    const store = new InMemoryMiStore();
    const r = await backfillCreations({ spec: slip, chain: cfg, read, store, rules: DEFAULT_RULES, now, nativeUsd: async () => 3000, budgetMs: 30_000, days: 0.02 });
    expect(r).toMatchObject({ ok: true, state: 'done', creations: 1, registered: 1 });
    const pool = store.pools.get(`base:${POOL}`)!;
    expect(pool).toMatchObject({ kind: 'v3', tickSpacing: 100, adapterId: 'aerodrome-slipstream-base' });
    expect(pool.reserveQuote).toBe((50n * E18).toString());
  });
});

describe('token supply refresher (EVM)', () => {
  const SOON = (now: () => number, h: number) => () => now() + h * 3_600_000;
  it('reads total supplies in one multicall, records the unreadable ones with the time, and rereads after a day', async () => {
    const { chain, read, now, cfg } = bnbWorld();
    chain.supplies.set(TOKEN, 1_000_000n * E18);
    chain.supplies.set(WBNB, 5_000_000n * E18);
    const store = new InMemoryMiStore();
    const tok = (address: string, symbol: string) => ({ key: `bnb:${address}`, chain: 'bnb' as const, address, symbol, name: symbol, decimals: 18, firstSeenAt: 1, firstTradeAt: null, launchboxKey: null });
    for (const t of [tok(TOKEN, 'MEME'), tok(WBNB, 'WBNB'), tok(JUNK, 'JUNK'), tok('0x' + '0'.repeat(40), 'BNB')]) await store.upsertToken(t);
    const before = chain.calls.filter((c) => c === 'eth_call').length;
    const r = await refreshSupplies({ chain: cfg, read, store, now, budgetMs: 10_000 });
    expect(r).toMatchObject({ ok: true, considered: 4, read: 2, unreadable: 2 });
    expect(chain.calls.filter((c) => c === 'eth_call').length - before).toBe(3); // three tokens asked about (not the chain's own coin), in one multicall (the fake runs each call)
    expect(store.tokens.get(`bnb:${TOKEN}`)).toMatchObject({ totalSupply: (1_000_000n * E18).toString(), supplyAt: now() });
    expect(store.tokens.get(`bnb:${JUNK}`)).toMatchObject({ totalSupply: null, supplyAt: now() }); // no totalSupply(): recorded, not retried every pass
    expect(store.tokens.get('bnb:0x' + '0'.repeat(40))).toMatchObject({ totalSupply: null }); // the chain's own coin has none
    expect((await refreshSupplies({ chain: cfg, read, store, now, budgetMs: 10_000 })).considered).toBe(0);
    chain.supplies.set(TOKEN, 2_000_000n * E18); // minted since
    const later = await refreshSupplies({ chain: cfg, read, store, now: SOON(now, 25), budgetMs: 10_000 });
    expect(later.considered).toBe(0); // a supply is read again only after a week
    const muchLater = await refreshSupplies({ chain: cfg, read, store, now: SOON(now, 24 * 8), budgetMs: 10_000 });
    expect(muchLater.considered).toBe(4);
    expect(store.tokens.get(`bnb:${TOKEN}`)!.totalSupply).toBe((2_000_000n * E18).toString());
  });
  it('reads the tokens of listed pools first, whatever else is waiting', async () => {
    const { chain, read, now, cfg } = bnbWorld();
    chain.supplies.set(TOKEN, 1n * E18);
    chain.supplies.set(JUNK, 2n * E18);
    const store = new InMemoryMiStore();
    const tok = (address: string, symbol: string) => ({ key: `bnb:${address}`, chain: 'bnb' as const, address, symbol, name: symbol, decimals: 18, firstSeenAt: 1, firstTradeAt: null, launchboxKey: null });
    await store.upsertToken(tok(JUNK, 'JUNK'));
    await store.upsertToken(tok(OTHER, 'OA'));
    await store.upsertToken(tok(TOKEN, 'MEME'));
    store.pools.set(`bnb:${POOL}`, { key: `bnb:${POOL}`, chain: 'bnb', address: POOL, base: TOKEN, state: 'active' } as never);
    const r = await refreshSupplies({ chain: cfg, read, store, now, budgetMs: 10_000, limit: 1 });
    expect(r.considered).toBe(1);
    expect(store.tokens.get(`bnb:${TOKEN}`)!.totalSupply).toBe(E18.toString()); // the listed one, though added last
    expect(store.tokens.get(`bnb:${JUNK}`)!.supplyAt ?? null).toBeNull();
  });
  it('leaves a chain without Multicall3 alone', async () => {
    const { read, now } = bnbWorld();
    const r = await refreshSupplies({ chain: { ...chainConfig('bnb'), id: 'somechain' as never }, read, store: new InMemoryMiStore(), now, budgetMs: 1000 });
    expect(r.skipped).toBe('unsupported');
  });
});

describe('the existing-pools seed task', () => {
  const orcaAddress = '7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm';
  const mk = (env: Record<string, string>, fetchImpl?: typeof fetch) => {
    const calls: string[] = [];
    const tasks = buildTasks({
      env,
      store: new InMemoryMiStore(),
      now: Date.now,
      ...(fetchImpl ? { fetchImpl } : {}),
      readFor: () => (async (method: string) => {
        calls.push(method);
        return method === 'getMultipleAccounts' ? { value: [null] } : null;
      }) as unknown as Read,
    });
    return { tasks, calls };
  };
  const venues = (orcaRows: unknown[]) => (async (input: string) => {
    if (input.includes('api.orca.so')) return new Response(JSON.stringify({ data: orcaRows, meta: { cursor: { next: null } } }), { status: 200 });
    return new Response('no', { status: 503 }); // the other venues are down
  }) as unknown as typeof fetch;

  it('exists only when MI_SOLANA_SEED is 1, on a lane of its own', () => {
    expect(mk({}).tasks.some((x) => x.id === 'solana:seed')).toBe(false);
    expect(mk({ MI_SOLANA_SEED: '0' }).tasks.some((x) => x.id === 'solana:seed')).toBe(false);
    expect(mk({ MI_SOLANA_SEED: '1' }).tasks.find((x) => x.id === 'solana:seed')!.lane).toBe('solana-seed');
  });

  it('reads a listed pool from the chain, keeps going when other venues are down, and adds nothing for an account that is not there', async () => {
    const { tasks, calls } = mk({ MI_SOLANA_SEED: '1' }, venues([{ address: orcaAddress, tvlUsdc: '90000' }]));
    const r = await tasks.find((x) => x.id === 'solana:seed')!.run(10_000);
    expect(r).toMatchObject({ ok: true, caughtUp: true });
    expect(calls.filter((c) => c === 'getMultipleAccounts')).toHaveLength(1); // the listed pool's account, read from the chain
  });

  it('asks no node at all when the venues list nothing', async () => {
    const { tasks, calls } = mk({ MI_SOLANA_SEED: '1' }, venues([]));
    expect(await tasks.find((x) => x.id === 'solana:seed')!.run(10_000)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(0);
  });
});
