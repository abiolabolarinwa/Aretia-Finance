import { beforeEach, describe, expect, it } from 'vitest';
import { chainConfig } from '../src/swings/mi/chains.js';
import { specById } from '../src/swings/mi/dexes.js';
import { runAdapter } from '../src/swings/mi/engine.js';
import { DEFAULT_RULES } from '../src/swings/mi/lifecycle.js';
import { InMemoryMiStore } from '../src/swings/mi/store.js';
import { FakeChain, pairCreatedLog, v2SwapLog } from '../src/swings/mi/testkit.js';
import { resetBudgets } from './_limits.js';
import { resetRateLimit } from './_rpcProxy.js';
import { issueSession } from './_swingsAuth.js';
import { handleMi, handleMiAdmin, handleMiRun, miOhlcv, miTrades, resetMiCache, resetTrackState, type MiEnv } from './_marketIndexer.js';

const spec = specById('pancakeswap-v2-bnb')!;
const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';
const USDT = '0x55d398326f99059ff775485246999027b3197955';
const TOKEN = '0x' + 'a1'.repeat(20);
const POOL = '0x' + 'c3'.repeat(20);
const E18 = 10n ** 18n;
const maker = (i: number): string => '0x' + (i + 16).toString(16).padStart(2, '0').repeat(20);

/** A store filled by the real engine from a simulated chain: one active USDT-quoted market with a busy hour. */
async function seeded() {
  const chain = new FakeChain(1000, 1_700_000_000, 30);
  chain.addToken(WBNB, 'WBNB', 18);
  chain.addToken(USDT, 'USDT', 18);
  chain.addToken(TOKEN, 'MEME', 18, 'Meme Token');
  chain.reserves.set(POOL, [1_000_000n * E18, 50_000n * E18]);
  chain.mine([pairCreatedLog(spec.factory, TOKEN, USDT, POOL)]);
  chain.mineEmpty(30);
  for (let i = 0; i < 12; i++) {
    // alternate buys (USDT in, token out) and sells (token in, USDT out), 100 USDT each, from different accounts
    chain.mine([i % 2 === 0 ? v2SwapLog(POOL, { in1: 100n * E18, out0: (1000n + BigInt(i)) * E18 }, maker(i)) : v2SwapLog(POOL, { in0: 1000n * E18, out1: 100n * E18 }, maker(i))]);
    chain.mineEmpty(2);
  }
  chain.mineEmpty(5);
  const store = new InMemoryMiStore();
  const now = () => (chain.blocks[chain.blocks.length - 1]!.time + 5) * 1000;
  await runAdapter({ spec, chain: { ...chainConfig('bnb', { MI_CONFIRMATIONS_BNB: '2' }), maxRange: 200, lookback: 400 }, read: chain.read, store, rules: DEFAULT_RULES, now });
  return { store, chain, now: now() };
}

const env: MiEnv = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SWINGS_SESSION_SECRET: 'secret-for-tests', ADMIN_WALLETS: '0x' + 'a'.repeat(40), CRON_SECRET: 'cron-secret' };
const nofetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch;
const get = (store: InMemoryMiStore, now: number, path: string, query: Record<string, string> = {}, ip = '9.9.9.9') => handleMi({ method: 'GET', query: { path, ...query }, authorization: null, ip, env, fetchImpl: nofetch, now }, store);
const body = (o: { body: string }) => JSON.parse(o.body);

beforeEach(() => {
  resetBudgets();
  resetRateLimit();
  resetMiCache();
  resetTrackState();
});

describe('GET /api/v1 (public read API)', () => {
  it('lists new pairs with real indexed numbers, evidence level and a safe route into the swap flow', async () => {
    const { store, now } = await seeded();
    const out = await get(store, now, 'pools/new', { chain: 'bnb', limit: '5' });
    expect(out.status).toBe(200);
    expect(out.headers['access-control-allow-origin']).toBe('*');
    expect(out.headers['cache-control']).toMatch(/s-maxage=10/);
    const { data, meta } = body(out);
    expect(meta.version).toBe('v1');
    expect(data).toHaveLength(1);
    const p = data[0];
    expect(p).toMatchObject({ chain: 'bnb', address: POOL, state: 'active', dexName: 'PancakeSwap V2', kind: 'v2' });
    expect(p.base).toMatchObject({ symbol: 'MEME', address: TOKEN, decimals: 18 });
    expect(p.quote).toMatchObject({ symbol: 'USDT', nameFlags: [] });
    expect(p.price.usd).toBeGreaterThan(0);
    expect(p.txns.buys.h24).toBe(6);
    expect(p.txns.sells.h24).toBe(6);
    expect(p.volume.usd.h24).toBeCloseTo(1200, 6);
    expect(p.liquidity.usd).toBeCloseTo(100_000, 6);
    expect(p.evidence).toBe('live-verified');
    // The swap link only opens the wallet's swap screen with the token chosen; nothing is executed by the API.
    expect(p.links.swap).toBe(`/wallet#/swap/bnb/${TOKEN}`);
    expect(JSON.stringify(data)).not.toMatch(/service|secret|apikey/i);
  });

  it('pages without repeats and validates every parameter', async () => {
    const { store, now } = await seeded();
    for (const bad of <Record<string, string>[]>[{ limit: '0' }, { limit: '101' }, { limit: 'x' }, { chain: 'dogechain' }, { state: 'bogus' }, { maxAgeHours: '-1' }, { q: '<script>' }, { dex: 'DROP TABLE' }]) {
      const out = await get(store, now, 'pools/new', bad);
      expect(out.status, JSON.stringify(bad)).toBe(400);
      expect(body(out).error.code).toMatch(/^bad-/);
    }
    expect((await get(store, now, 'pools/new', { cursor: '!!!' })).status).toBe(200);
  });

  it('searches by symbol and address, and trending ranks only guarded, real activity', async () => {
    const { store, now } = await seeded();
    expect(body(await get(store, now, 'pools/search', { q: 'meme' })).data).toHaveLength(1);
    expect(body(await get(store, now, 'pools/search', { q: TOKEN })).data).toHaveLength(1);
    expect(body(await get(store, now, 'pools/search', { q: 'zzz' })).data).toHaveLength(0);
    expect((await get(store, now, 'pools/search')).status).toBe(400);
    const t = body(await get(store, now, 'pools/trending'));
    expect(t.data.ranked).toHaveLength(1);
    expect(t.data.ranked[0]).toMatchObject({ rank: 1, address: POOL });
    // Paid placements never appear in the ranked list; they are returned apart (empty here: none is running).
    expect(t.data.promoted).toEqual([]);
    expect(t.meta.method).toMatch(/discounted/);
  });

  it('gives a pool detail, its trades and its candles from stored trades only', async () => {
    const { store, now } = await seeded();
    const detail = body(await get(store, now, `pools/bnb/${POOL}`));
    expect(detail.data.pool.address).toBe(POOL);
    expect(detail.data.otherMarketsOfToken).toEqual([]);
    expect(detail.meta.indexedThroughBlock).toBeGreaterThan(0);
    const trades = body(await get(store, now, `pools/bnb/${POOL}/trades`, { limit: '5' }));
    expect(trades.data).toHaveLength(5);
    expect(trades.data[0].unix).toBeGreaterThanOrEqual(trades.data[4].unix);
    expect(trades.data[0].price).toMatch(/^\d/);
    // `before` is a unix time in seconds, which has ten digits: the page before the oldest trade just read must be accepted.
    const older = await get(store, now, `pools/bnb/${POOL}/trades`, { limit: '5', before: String(trades.data[4].unix) });
    expect(older.status).toBe(200);
    expect(body(older).data.every((x: { unix: number }) => x.unix < trades.data[4].unix)).toBe(true);
    expect((await get(store, now, `pools/bnb/${POOL}/trades`, { before: '12345678901' })).status).toBe(400);
    const candles = body(await get(store, now, `pools/bnb/${POOL}/candles`, { tf: '5m' }));
    expect(candles.meta.unit).toBe('usd');
    expect(candles.data.length).toBeGreaterThan(0);
    for (const [t, o, h, l, c, v] of candles.data) {
      expect(t % 300).toBe(0);
      expect(h).toBeGreaterThanOrEqual(Math.max(o, c));
      expect(l).toBeLessThanOrEqual(Math.min(o, c));
      expect(v).toBeGreaterThan(0);
    }
    expect((await get(store, now, `pools/bnb/${POOL}/candles`, { tf: '7m' })).status).toBe(400);
  });

  it('gives a token with every market it is in', async () => {
    const { store, now } = await seeded();
    const t = body(await get(store, now, `tokens/bnb/${TOKEN}`));
    expect(t.data.token.symbol).toBe('MEME');
    expect(t.data.markets).toHaveLength(1);
    expect(t.data.firstTradeAt).not.toBeNull();
    expect((await get(store, now, `tokens/bnb/0x${'9'.repeat(40)}`)).status).toBe(404);
  });

  it('lists the tradable tokens of a chain as bare addresses, for a wallet to be checked against on-chain, and validates the request', async () => {
    const { store, now } = await seeded();
    const res = await get(store, now, 'tokens/bnb');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('s-maxage=900');
    expect(body(res).data).toEqual({ chain: 'bnb', count: 1, addresses: [TOKEN] });
    expect(body(await get(store, now, 'tokens/ethereum')).data.addresses).toEqual([]);
    expect((await get(store, now, 'tokens/bnb', { limit: '0' })).status).toBe(400);
    expect((await get(store, now, 'tokens/bnb', { limit: '5001' })).status).toBe(400);
    expect((await get(store, now, 'tokens/bnb', { limit: '5000' })).status).toBe(200);
    expect((await get(store, now, 'tokens/mars')).status).toBe(400);
    expect((await get(store, now, 'tokens/solana')).status).toBe(400);
  });

  it('rejects malformed paths, honestly refuses Solana, and answers CORS preflight', async () => {
    const { store, now } = await seeded();
    expect((await get(store, now, 'pools/bnb/0x123')).status).toBe(400);
    expect((await get(store, now, 'pools/mars/' + POOL)).status).toBe(400);
    expect((await get(store, now, 'pools/solana/0x123')).status).toBe(400);
    expect((await get(store, now, 'pools/solana/So11111111111111111111111111111111111111112')).status).toBe(404);
    expect((await get(store, now, 'nothing/here')).status).toBe(404);
    expect((await get(store, now, '../../etc/passwd')).status).toBe(404);
    expect((await handleMi({ method: 'POST', query: {}, authorization: null, ip: '1.1.1.1', env, fetchImpl: nofetch, now }, store)).status).toBe(405);
    expect((await handleMi({ method: 'OPTIONS', query: {}, authorization: null, ip: '1.1.1.1', env, fetchImpl: nofetch, now }, store)).status).toBe(204);
  });

  it('reports every chain and DEX with its evidence, and lists what is not indexed', async () => {
    const { store, now } = await seeded();
    const s = body(await get(store, now, 'status')).data;
    expect(s.chains.map((c: { id: string }) => c.id).sort()).toEqual(['base', 'bnb', 'ethereum', 'polygon', 'robinhood', 'solana']);
    expect(s.chains.find((c: { id: string }) => c.id === 'solana')).toMatchObject({ supported: true, adapters: 8 });
    expect(s.dexes.find((d: { id: string }) => d.id === 'orca-whirlpool-solana')).toMatchObject({ evidence: 'live-verified', state: 'not-running' });
    expect(s.chains.find((c: { id: string }) => c.id === 'bnb').running).toBe(1);
    expect(s.dexes.find((d: { id: string }) => d.id === 'pancakeswap-v2-bnb').state).toBe('ok');
    expect(s.dexes.find((d: { id: string }) => d.id === 'apeswap-v2-polygon').state).toBe('not-running');
    expect(s.notIndexed).toEqual([]);
    expect(s.dexes.find((d: { id: string }) => d.id === 'meteora-dlmm-solana')).toMatchObject({ discovery: 'on-request' });
    expect(s.dexes.find((d: { id: string }) => d.id === 'raydium-amm-v4-solana')).toMatchObject({ discovery: 'creation' });
    expect(s.dexes.find((d: { id: string }) => d.id === 'uniswap-v4-ethereum')).toMatchObject({ kind: 'v4', evidence: 'fixture-tested' });
  });

  it('rate limits per address and does not count other addresses', async () => {
    const { store, now } = await seeded();
    let last = 200;
    for (let i = 0; i < 125; i++) last = (await get(store, now + i * 10_000 * 0, 'status', { n: String(i) }, '7.7.7.7')).status;
    expect(last).toBe(429);
    expect((await get(store, now, 'status', { n: 'x' }, '8.8.8.8')).status).toBe(200);
  });

  it('does not list a market an administrator paused', async () => {
    const { store, now } = await seeded();
    await store.updatePool(`bnb:${POOL}`, { paused: true, state: 'suspended' });
    expect(body(await get(store, now, 'pools/new', { state: 'active,suspended' })).data).toHaveLength(1);
    expect((await get(store, now, `pools/bnb/${POOL}`)).status).toBe(404);
    expect(body(await get(store, now, 'pools/trending')).data.ranked).toHaveLength(0);
  });

  it('answers not-configured without a database', async () => {
    const out = await handleMi({ method: 'GET', query: { path: 'status' }, authorization: null, ip: '1.2.3.4', env: {}, fetchImpl: nofetch, now: 1 });
    expect(out.status).toBe(503);
  });
});

describe('owner controls', () => {
  const NOW = 1_800_000_000_000;
  const session = `Bearer ${issueSession('secret-for-tests', `evm:0x${'a'.repeat(40)}`, NOW).token}`;
  const db = (async (input: string | URL) => (String(input).includes('account_sessions') ? new Response('[]') : new Response('{}', { status: 404 }))) as unknown as typeof fetch;
  const call = (store: InMemoryMiStore, b: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    handleMiAdmin({ method: 'POST', origin: 'https://aretiafinance.org', authorization: session, ip: '1.1.1.1', body: b, env, fetchImpl: db, now: NOW, ...over } as Parameters<typeof handleMiAdmin>[0], store);

  it('is a 404 for anyone but the owner', async () => {
    const { store } = await seeded();
    for (const over of [{ authorization: null }, { authorization: 'Bearer nope' }, { method: 'GET' }, { origin: 'https://evil.example' }]) {
      const out = await call(store, { action: 'disable-adapter', adapterId: spec.id }, over);
      expect(out, JSON.stringify(over)).toMatchObject({ status: 404, body: '{"error":"not-found"}' });
    }
    expect(store.disabled.size).toBe(0);
    expect(store.audit).toHaveLength(0);
  });

  it('disables and re-enables an adapter, pauses and resumes a market, queues a backfill, and writes an audit entry for each', async () => {
    const { store } = await seeded();
    expect((await call(store, { action: 'disable-adapter', adapterId: spec.id, reason: 'RPC problems' })).status).toBe(200);
    expect(store.disabled.has(spec.id)).toBe(true);
    expect((await call(store, { action: 'enable-adapter', adapterId: spec.id })).status).toBe(200);
    expect(store.disabled.size).toBe(0);
    expect((await call(store, { action: 'pause-pool', chain: 'bnb', pool: POOL, reason: 'reported scam' })).status).toBe(200);
    expect(store.pools.get(`bnb:${POOL}`)).toMatchObject({ paused: true, state: 'suspended' });
    expect((await call(store, { action: 'resume-pool', chain: 'bnb', pool: POOL })).status).toBe(200);
    expect(store.pools.get(`bnb:${POOL}`)).toMatchObject({ paused: false, state: 'validating' });
    const bf = body(await call(store, { action: 'backfill', adapterId: spec.id, fromBlock: 100, toBlock: 900 }));
    expect(bf.ok).toBe(true);
    expect(store.jobs.get(bf.jobId)).toMatchObject({ status: 'pending', fromBlock: 100, toBlock: 900, doneBlock: 99 });
    expect(store.audit.map((a) => a.action)).toEqual(['disable-adapter', 'enable-adapter', 'pause-pool', 'resume-pool', 'backfill']);
    expect(store.audit.every((a) => a.actor === `evm:0x${'a'.repeat(40)}` && a.at === NOW)).toBe(true);
    const overview = body(await call(store, { action: 'overview' }));
    expect(overview.audit).toHaveLength(5);
    expect(overview.jobs).toHaveLength(1);
  });

  it('validates what it is given', async () => {
    const { store } = await seeded();
    for (const b of [{ action: 'disable-adapter', adapterId: 'nope' }, { action: 'pause-pool', chain: 'bnb', pool: '0x1' }, { action: 'backfill', adapterId: spec.id, fromBlock: 5, toBlock: 1 }, { action: 'backfill', adapterId: spec.id, fromBlock: 0, toBlock: 999_999_999 }, { action: 'requeue-job', jobId: '../x' }, { action: 'explode' }]) {
      expect((await call(store, b)).status, JSON.stringify(b)).toBe(400);
    }
    expect((await call(store, { action: 'pause-pool', chain: 'bnb', pool: '0x' + '9'.repeat(40) })).status).toBe(404);
    expect(store.audit).toHaveLength(0);
  });
});

describe('scheduled run secret', () => {
  it('uses MI_CRON_SECRET alone when it is set, and CRON_SECRET otherwise', async () => {
    const { store } = await seeded();
    const call = (e: MiEnv, auth: string) => handleMiRun({ method: 'GET', query: {}, authorization: auth, ip: '1.1.1.1', env: e, fetchImpl: nofetch, now: 1 }, store);
    const both = { ...env, MI_CRON_SECRET: 'indexer-only' };
    expect((await call(both, 'Bearer cron-secret')).status).toBe(401);
    expect((await call(both, 'Bearer indexer-only')).status).not.toBe(401);
    expect((await call(env, 'Bearer cron-secret')).status).not.toBe(401);
  });
});

describe('scheduled run', () => {
  it('needs the cron secret', async () => {
    const { store } = await seeded();
    const call = (authorization: string | null) => handleMiRun({ method: 'GET', query: {}, authorization, ip: '1.1.1.1', env, fetchImpl: nofetch, now: 1 }, store);
    expect((await call(null)).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
    expect((await handleMiRun({ method: 'GET', query: {}, authorization: 'Bearer ', ip: '1', env: { ...env, CRON_SECRET: '' }, fetchImpl: nofetch, now: 1 }, store)).status).toBe(401);
  });
});

describe('candles for the existing TradingView chart (source=aretia)', () => {
  const ask = (store: InMemoryMiStore, now: number, q: Record<string, string>) => miOhlcv({ query: { chain: 'bnb', pool: POOL, tf: 'minute', agg: '5', before: String(Math.floor(now / 1000)), limit: '300', ...q }, env, fetchImpl: nofetch, now, ip: '3.3.3.3' }, store);

  it('answers in the shape the chart reads, newest first, from stored trades', async () => {
    const { store, now } = await seeded();
    const out = await ask(store, now, {});
    expect(out.status).toBe(200);
    const b = JSON.parse(out.body);
    const list: number[][] = b.data.attributes.ohlcv_list;
    expect(list.length).toBeGreaterThan(1);
    expect(list[0]![0]).toBeGreaterThan(list[list.length - 1]![0]!);
    for (const [t, o, h, l, c, v] of list) {
      expect(t! % 300).toBe(0);
      expect(h).toBeGreaterThanOrEqual(Math.max(o!, c!));
      expect(l).toBeLessThanOrEqual(Math.min(o!, c!));
      expect(v).toBeGreaterThan(0);
    }
    expect(b.unit).toBe('usd');
    expect(b.source).toBe('aretia-index');
  });

  it('never converts a native-quoted pool to dollars, and refuses malformed asks', async () => {
    const { store, now } = await seeded();
    // The same market, pretending its quote is the wrapped native coin: dollars are not available, token units are.
    await store.updatePool(`bnb:${POOL}`, { quote: WBNB });
    expect(JSON.parse((await ask(store, now, { currency: 'usd' })).body).data.attributes.ohlcv_list).toEqual([]);
    expect(JSON.parse((await ask(store, now, { currency: 'token' })).body).data.attributes.ohlcv_list.length).toBeGreaterThan(0);
    for (const q of <Record<string, string>[]>[{ tf: 'week' }, { agg: '7' }, { limit: '0' }, { token: 'other' }, { pool: '0x123' }, { chain: 'solana' }]) expect((await ask(store, now, q)).status, JSON.stringify(q)).toBe(400);
    expect((await ask(store, now, { pool: '0x' + '9'.repeat(40) })).status).toBe(404);
  });
});

describe('what the status says about a failure', () => {
  it('shows the reason with links and keys removed, cut short', async () => {
    const { publicError } = await import('../src/swings/mi/api.js');
    const text = publicError('rpc eth_getLogs failed at https://bsc.example.org/v1/abcdefghijklmnopqrstuvwxyz0123456789: 429 Too  many requests ' + 'x'.repeat(300));
    expect(text).not.toContain('https://');
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(text).toContain('[node]');
    expect(text.length).toBeLessThanOrEqual(160);
  });
});

describe('top and gainers from the index', () => {
  it('top lists active markets by dollar volume; gainers need real liquidity, trades and accounts and a rise', async () => {
    const { store, now } = await seeded();
    const top = body(await get(store, now, 'pools/top', { chain: 'bnb' }));
    expect(top.data).toHaveLength(1);
    expect(top.data[0].address).toBe(POOL);
    const g = body(await get(store, now, 'pools/gainers', { window: 'h24' }));
    expect(g.meta.window).toBe('h24');
    expect(g.meta.method).toMatch(/liquidity/);
    // The seeded market's price is flat (buys and sells at the same price), so it has not risen: not a gainer.
    expect(g.data).toEqual([]);
    expect((await get(store, now, 'pools/gainers', { window: 'w1' })).status).toBe(400);
  });
});

describe('POST /api/v1/track', () => {
  const OLD = '0x' + 'd9'.repeat(20);
  async function world() {
    const chain = new FakeChain(1000, 1_700_000_000, 30);
    chain.addToken(WBNB, 'WBNB', 18);
    chain.addToken(TOKEN, 'OLD', 18, 'Old');
    chain.reserves.set(OLD, [1_000_000n * E18, 100n * E18]);
    chain.pairs.set(OLD, { factory: spec.factory, token0: TOKEN, token1: WBNB });
    chain.mine([v2SwapLog(OLD, { in1: E18, out0: 10_000n * E18 }, maker(1))]);
    chain.mineEmpty(30);
    return { chain, store: new InMemoryMiStore() };
  }
  const post = (store: InMemoryMiStore, chain: FakeChain, b: unknown, over: Record<string, unknown> = {}) =>
    handleMi({ method: 'POST', query: { path: 'track' }, origin: 'https://aretiafinance.org', body: b, authorization: null, ip: '5.5.5.5', env, fetchImpl: nofetch, now: 1_700_100_000_000, ...over } as Parameters<typeof handleMi>[0], store, { readFor: () => chain.read });

  it('adds an existing pool of a catalogued DEX and reads its swaps; a repeat is not read again', async () => {
    const { chain, store } = await world();
    const out = await post(store, chain, { chain: 'bnb', pool: OLD });
    expect(out.status).toBe(200);
    expect(body(out).data).toMatchObject({ status: 'tracked', alreadyKnown: false, trades: 1 });
    expect(store.pools.get(`bnb:${OLD}`)).toMatchObject({ createdAt: 0, createdTx: 'tracked' });
    // Its age is unknown, and says so (no invented date).
    const listed = body(await get(store, 1_700_100_000_000, 'pools/new', { state: 'active,inactive' })).data[0];
    expect(listed.ageSeconds).toBeNull();
    expect(listed.createdAt).toBeNull();
    expect(body(await post(store, chain, { chain: 'bnb', pool: OLD })).data.status).toBe('recent');
  });

  it('is for the site only, validates input, and is rate limited', async () => {
    const { chain, store } = await world();
    expect((await post(store, chain, { chain: 'bnb', pool: OLD }, { origin: 'https://evil.example' })).status).toBe(404);
    expect((await post(store, chain, { chain: 'bnb', pool: OLD }, { origin: null })).status).toBe(404);
    expect((await post(store, chain, { chain: 'mars', pool: OLD })).status).toBe(400);
    expect((await post(store, chain, { chain: 'bnb', pool: '0x12' })).status).toBe(400);
    expect(body(await post(store, chain, { chain: 'bnb', pool: '0x' + '77'.repeat(20) })).data.status).toBe('unsupported');
    expect(store.pools.size).toBe(0);
    let last = 200;
    for (let i = 0; i < 12; i++) last = (await post(store, chain, { chain: 'bnb', pool: '0x' + (i + 16).toString(16).repeat(20) })).status;
    expect(last).toBe(429);
  });
});

describe('trades for the chart table, from the index', () => {
  it('gives the stored trades of a followed dollar-quoted pool, in the table shape, from either side', async () => {
    const { store, now } = await seeded();
    const base = await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store);
    expect(base).not.toBeNull();
    expect(base!.length).toBe(12);
    expect(base![0]).toMatchObject({ kind: expect.stringMatching(/^(buy|sell)$/), usd: 100 });
    expect(base![0]!.priceUsd).toBeGreaterThan(0);
    expect(base![0]!.tx).toMatch(/^0x/);
    // Newest first, and the other side of the pool flips what a buy is.
    expect(base![0]!.t).toBeGreaterThanOrEqual(base![1]!.t);
    const quote = await miTrades({ chain: 'bnb', pool: POOL, token: 'quote', env, fetchImpl: nofetch, now }, store);
    expect(quote![0]!.kind).not.toBe(base![0]!.kind);
    expect(quote![0]!.priceUsd).toBeNull();
  });

  it('serves a pool quoted in the chain coin too, with no dollar value (none is converted at the current rate)', async () => {
    const { store, now } = await seeded();
    await store.updatePool(`bnb:${POOL}`, { quote: WBNB });
    const rows = await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store);
    expect(rows!.length).toBeGreaterThan(0);
    expect(Number.isNaN(rows![0]!.usd)).toBe(true);
    expect(rows![0]!.priceUsd).toBeNull();
    expect(rows![0]!.quoteAmount).toBeGreaterThan(0);
  });

  it('gives a pool quoted in the chain coin a dollar value at the coin price of each trade time, from its dollar pool', async () => {
    const { store, now } = await seeded();
    await store.updatePool(`bnb:${POOL}`, { quote: WBNB });
    const p = (await store.getPools([`bnb:${POOL}`])).get(`bnb:${POOL}`)!;
    const plain = await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store);
    // WBNB / USDT, the chain's pinned dollar pool, at $600 shortly before every trade.
    const REF = '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae';
    await store.insertPool({ ...p, key: `bnb:${REF}`, address: REF, base: WBNB, quote: USDT });
    const first = Math.min(...plain!.map((t) => t.t / 1000));
    await store.putTrades(p.adapterId, [{ chain: 'bnb', pool: REF, id: '0xref:0', block: 1, blockHash: '0x1', time: first - 60, side: 'buy', baseAmount: '1', quoteAmount: '600', price: '600', maker: '0x' + '1'.repeat(40) }]);
    resetMiCache();
    const rows = await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store);
    const r = rows![0]!;
    expect(r.usd).toBeCloseTo(r.quoteAmount * 600, 6);
    expect(r.priceUsd).toBeCloseTo((r.quoteAmount / r.tokenAmount) * 600, 3);
  });

  it('answers null when its indexer has stopped or fallen behind, so the table is not days older than the chart', async () => {
    const { store, now } = await seeded();
    const fresh = await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store);
    expect(fresh).not.toBeNull();
    expect(await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now: now + 16 * 60_000 }, store)).toBeNull();
    expect(await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env, fetchImpl: nofetch, now: now + 10 * 60_000 }, store)).not.toBeNull();
  });

  it('answers null for a pool it does not follow, a chain it does not index, or no storage, so the usual source is read', async () => {
    const { store, now } = await seeded();
    expect(await miTrades({ chain: 'bnb', pool: '0x' + '9'.repeat(40), token: 'base', env, fetchImpl: nofetch, now }, store)).toBeNull();
    expect(await miTrades({ chain: 'robinhood', pool: POOL, token: 'base', env, fetchImpl: nofetch, now }, store)).toBeNull();
    expect(await miTrades({ chain: 'bnb', pool: POOL, token: 'base', env: {}, fetchImpl: nofetch, now })).toBeNull();
  });
});

describe('pool pages and the distance to the data server', () => {
  /** A store whose every call takes one "round trip"; counts how many round trips a request waits for, in sequence. */
  function slow(store: InMemoryMiStore) {
    let inflight = 0;
    let rounds = 0;
    const wrapped = new Proxy(store, {
      get(t, k) {
        const v = (t as unknown as Record<string | symbol, unknown>)[k];
        if (typeof v !== 'function' || typeof k !== 'string' || !/^(getPools|getTokens|listPools|listHealth|windowTrades|lastTradeBefore|recentTrades|tradesSince)$/.test(k)) return typeof v === 'function' ? v.bind(t) : v;
        return async (...a: unknown[]) => {
          if (inflight === 0) rounds++; // a call that starts when nothing is waiting is a new round trip in the chain
          inflight++;
          await new Promise((r) => setTimeout(r, 5));
          inflight--;
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    return { store: wrapped as InMemoryMiStore, rounds: () => rounds };
  }

  it('asks for what it can at the same time: 3 round trips for a pool page, 1 for its trades and candles', async () => {
    const { store, now } = await seeded();
    const addr = (await store.listPools({ sort: 'newest', limit: 1, states: ['active', 'awaiting_liquidity', 'inactive'] })).pools[0]!;
    for (const [path, trips] of [['pools/bnb/' + addr.address, 3], ['pools/bnb/' + addr.address + '/trades', 1], ['pools/bnb/' + addr.address + '/candles', 1]] as const) {
      resetMiCache();
      const s = slow(store);
      const out = await get(s.store, now, path);
      expect(out.status, path).toBe(200);
      expect(s.rounds(), path).toBeLessThanOrEqual(trips);
    }
  });

  it('still answers 404 and 400 for a missing pool or a bad parameter', async () => {
    const { store, now } = await seeded();
    expect((await get(store, now, 'pools/bnb/' + '0x' + '7'.repeat(40) + '/trades')).status).toBe(404);
    expect((await get(store, now, 'pools/bnb/' + '0x' + '7'.repeat(40) + '/candles')).status).toBe(404);
    const addr = (await store.listPools({ sort: 'newest', limit: 1, states: ['active', 'awaiting_liquidity', 'inactive'] })).pools[0]!;
    expect((await get(store, now, `pools/bnb/${addr.address}/trades`, { limit: '0' })).status).toBe(400);
    expect((await get(store, now, `pools/bnb/${addr.address}/candles`, { tf: '7y' })).status).toBe(400);
  });
});
