import { describe, expect, it } from 'vitest';
import { convertRowsToUsd, fillReferenceGaps, findReferencePool, latestQuotePrice, loadQuoteReference, MAX_REFERENCE_AGE_S, referencePriceAt } from './quoteReference.js';
import { InMemoryMiStore } from './store.js';
import { chainConfig } from './chains.js';
import type { MiPool, MiTrade } from './types.js';
import { miOhlcv } from '../../../api/_marketIndexer.js';

const cfg = chainConfig('base');
const WETH = cfg.quoteTokens.find((q) => q.symbol === 'WETH')!.address;
const USDC = cfg.quoteTokens.find((q) => q.symbol === 'USDC')!.address;
const TOKEN = '0x' + 'b6'.repeat(20);
const SPACEX_POOL = '0x' + 'c4'.repeat(20);
const ETH_POOL = '0x' + 'e7'.repeat(20);
const T0 = 1_793_766_000;

const pool = (address: string, base: string, quote: string, over: Partial<MiPool> = {}): MiPool => ({
  key: `base:${address}`, chain: 'base', address, adapterId: 'uniswap-v2-base', dex: 'uniswap-v2', kind: 'v2', feeTier: null, base, quote,
  baseDecimals: 18, quoteDecimals: base === USDC || quote === USDC ? 6 : 18, baseIsToken0: true, baseVault: null, quoteVault: null, tickSpacing: null, hooks: null,
  historyBlock: null, historyDone: true, createdBlock: 1, createdTx: '0x1', createdAt: (T0 - 100_000) * 1000, state: 'active', stateReason: '', stateAt: 0,
  reserveBase: null, reserveBase2: undefined, reserveQuote: null, reserveBlock: null, firstTradeAt: null, lastTradeAt: null, paused: false, stats: null, ...over,
} as unknown as MiPool);

const trade = (p: string, i: number, time: number, price: string, quoteAmount: string): MiTrade => ({
  chain: 'base', pool: p, id: `0x${i.toString(16).padStart(64, '0')}:0`, block: 100 + i, blockHash: '0x0', time, side: 'buy',
  baseAmount: '1000000000000000000', quoteAmount, price, maker: '0x' + 'ab'.repeat(20),
});

async function seeded(opts: { refTrades?: boolean } = {}) {
  const store = new InMemoryMiStore();
  await store.insertPool(pool(SPACEX_POOL, TOKEN, WETH));
  await store.insertPool(pool(ETH_POOL, WETH, USDC, { stats: null }));
  // SPACEX trades priced in WETH: 1e-6 then 2e-6 WETH (18 decimals: 1 WETH = 1e18), in two 15-minute candles.
  await store.putTrades('uniswap-v2-base', [trade(SPACEX_POOL, 1, T0 + 60, '0.000001000000000000', '2000000000000'), trade(SPACEX_POOL, 2, T0 + 960, '0.000002000000000000', '4000000000000')]);
  // The reference pool: WETH in USDC, 2000 then 2100.
  if (opts.refTrades !== false) await store.putTrades('uniswap-v2-base', [trade(ETH_POOL, 3, T0 - 600, '2000.000000000000000000', '2000000000'), trade(ETH_POOL, 4, T0 + 900, '2100.000000000000000000', '2100000000')]);
  return store;
}

describe('the quote token reference price', () => {
  it('finds the most liquid pool that pairs the quote token with a dollar stablecoin, either way round', async () => {
    const store = await seeded();
    const ref = await findReferencePool(store, 'base', WETH);
    expect(ref?.pool.address).toBe(ETH_POOL);
    expect(ref?.inverted).toBe(false);
    expect(ref?.label).toBe('WETH / USDC');
    // No dollar pool for a token that has none.
    expect(await findReferencePool(store, 'base', TOKEN)).toBeNull();
  });

  it('prices a moment from the newest reference trade at or before it, never one that is too old; a later one only when none is before it', () => {
    const pts: [number, number][] = [[100, 2000], [200, 2100]];
    expect(referencePriceAt(pts, 99)).toBe(2000); // none before: the first one after, within the limit
    expect(referencePriceAt(pts, 100 - MAX_REFERENCE_AGE_S - 1)).toBeNull();
    expect(referencePriceAt(pts, 150)).toBe(2000);
    expect(referencePriceAt(pts, 200)).toBe(2100);
    expect(referencePriceAt(pts, 200 + MAX_REFERENCE_AGE_S)).toBe(2100);
    expect(referencePriceAt(pts, 200 + MAX_REFERENCE_AGE_S + 1)).toBeNull();
    expect(referencePriceAt([], 5)).toBeNull();
  });

  it('converts candles with the price in force at the END of each candle, volume too, and drops a candle it cannot price', () => {
    const rows: [number, number, number, number, number, number][] = [[1000, 1e-6, 2e-6, 5e-7, 1e-6, 3], [2000, 2e-6, 2e-6, 2e-6, 2e-6, 1], [50, 1, 1, 1, 1, 1]];
    const out = convertRowsToUsd(rows, 900, [[1500, 2000], [2400, 2100]]);
    // The first candle ends at 1899: the 2000 reference. The second ends at 2899: 2100. The third (ends 949) has none before: the 2000 after it.
    expect(out).toEqual([[1000, 1e-6 * 2000, 2e-6 * 2000, 5e-7 * 2000, 1e-6 * 2000, 3 * 2000], [2000, 2e-6 * 2100, 2e-6 * 2100, 2e-6 * 2100, 2e-6 * 2100, 2100], [50, 2000, 2000, 2000, 2000, 2000]]);
  });

  it('reads reference trades from the index, and says nothing when there are none', async () => {
    const store = await seeded();
    const ref = await loadQuoteReference(store, 'base', WETH, T0, T0 + 1800);
    expect(ref?.label).toBe('WETH / USDC');
    expect(ref?.latest).toEqual({ price: 2100, at: T0 + 900 });
    expect(await loadQuoteReference(await seeded({ refTrades: false }), 'base', WETH, T0, T0 + 1800)).toBeNull();
  });

  it('fills a candle the first read did not reach with the reference pool’s last trade before it', async () => {
    const store = await seeded();
    const ref = await loadQuoteReference(store, 'base', WETH, T0, T0 + 1800);
    // A candle a day later, long after the trades read for the window: priced from the reference pool's last trade before it.
    const later = T0 + 86_400;
    await store.putTrades('uniswap-v2-base', [trade(ETH_POOL, 9, later - 600, '2200.000000000000000000', '2200000000')]);
    expect(referencePriceAt(ref!.points, later)).toBeNull();
    const filled = await fillReferenceGaps(store, 'base', ref!, [later]);
    expect(referencePriceAt(filled.points, later)).toBe(2200);
    // Nothing to fill: the same reference back.
    expect(await fillReferenceGaps(store, 'base', filled, [later])).toBe(filled);
  });

  it('prices the quote coin now from its dollar pool’s latest trade, and gives none when that trade is too old', async () => {
    const store = await seeded();
    expect(await latestQuotePrice(store, 'base', WETH, T0 + 1000)).toBe(2100);
    expect(await latestQuotePrice(store, 'base', WETH, T0 + 900 + MAX_REFERENCE_AGE_S + 1)).toBeNull();
  });

  it('uses the next dollar pool when the deepest one has no kept trades', async () => {
    const store = await seeded({ refTrades: false });
    const DEEP = '0x' + 'de'.repeat(20);
    await store.insertPool(pool(DEEP, WETH, USDC, { stats: { liquidityUsd: 9e9 } as unknown as MiPool['stats'] }));
    await store.putTrades('uniswap-v2-base', [trade(ETH_POOL, 3, T0 - 600, '2000.000000000000000000', '2000000000')]);
    const ref = await loadQuoteReference(store, 'base', WETH, T0, T0 + 1800);
    expect(ref?.pool).toBe(ETH_POOL);
  });
});

describe('dollar candles for a WETH-quoted pool (the chart asking the index)', () => {
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  const ask = (store: InMemoryMiStore, q: Record<string, string> = {}) =>
    miOhlcv({ query: { chain: 'base', pool: SPACEX_POOL, tf: 'minute', agg: '15', before: String(T0 + 1800), limit: '300', ...q }, env, fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch, now: (T0 + 1700) * 1000, ip: '4.4.4.4' }, store);

  it('converts with the time-aligned price and names the reference, instead of an empty list', async () => {
    const out = JSON.parse((await ask(await seeded())).body);
    expect(out.unit).toBe('usd-converted');
    expect(out.source).toBe('aretia-index');
    expect(out.reference).toMatchObject({ pool: ETH_POOL, label: 'WETH / USDC', price: 2100, at: T0 + 900 });
    const list: number[][] = out.data.attributes.ohlcv_list;
    expect(list).toHaveLength(2);
    // Newest first. The trade at T0+60 is in the candle starting T0 (aligned to 900 s), priced with the reference in force at that candle's end (2000, from T0-600).
    const first = list[1]!;
    expect(first[4]).toBeCloseTo(1e-6 * 2000, 12);
    expect(list[0]![4]).toBeCloseTo(2e-6 * 2100, 12);
  });

  it('shows a quiet market’s last trades, and says since when, instead of nothing', async () => {
    const later = T0 + 5 * 86_400;
    const quiet = async (q: Record<string, string>) =>
      miOhlcv({ query: { chain: 'base', pool: SPACEX_POOL, tf: 'minute', agg: '15', before: String(later), limit: '300', currency: 'token', ...q }, env, fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch, now: later * 1000, ip: '4.4.4.5' }, await seeded());
    const out = JSON.parse((await quiet({})).body);
    expect(out.data.attributes.ohlcv_list.length).toBeGreaterThan(0);
    expect(out.lastTradeAt).toBeLessThan(T0 + 1800);
    // An older window that is empty stays empty: only the newest one is filled in.
    const old = JSON.parse((await quiet({ before: String(T0 - 86_400) })).body);
    expect(old.data.attributes.ohlcv_list).toEqual([]);
    expect(old.lastTradeAt).toBeUndefined();
  });

  it('answers in the quote token as before, and an empty dollar list without a reference (never an invented rate)', async () => {
    const store = await seeded();
    const token = JSON.parse((await ask(store, { currency: 'token' })).body);
    expect(token.unit).toBe('quote');
    expect(token.data.attributes.ohlcv_list).toHaveLength(2);
    const bare = JSON.parse((await ask(await seeded({ refTrades: false }))).body);
    expect(bare.data.attributes.ohlcv_list).toEqual([]);
    expect(bare.reference).toBeUndefined();
  });
});
