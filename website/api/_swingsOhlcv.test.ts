import { beforeEach, describe, expect, it, vi } from 'vitest';

const miOhlcv = vi.fn();
vi.mock('./_marketIndexer.js', () => ({ miOhlcv: (...args: unknown[]) => miOhlcv(...args) }));

const { resetRateLimit } = await import('./_rpcProxy.js');
const { handleOhlcv, resetOhlcvCache } = await import('./_swingsOhlcv.js');

const POOL = '0xC42C64A0F871Ea81787aC2DFa3709cf20c0AabaF';
const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1000;
const q = (over: Record<string, string> = {}) => ({ chain: 'base', pool: POOL, tf: 'minute', agg: '15', before: String(NOW_S + 900), limit: '300', ...over });
const input = (query: Record<string, string>, fetchImpl: typeof fetch) => ({ method: 'GET', origin: null, authorization: null, ip: '5.5.5.5', query, env: {}, fetchImpl, now: NOW });
const ROWS = [[NOW_S - 900, 1, 2, 0.5, 1.5, 3]];
const indexAnswer = (rows: number[][]) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: { attributes: { ohlcv_list: rows } }, source: 'aretia-index' }) });

describe('candles come only from Aretia\'s own index', () => {
  beforeEach(() => {
    resetRateLimit();
    resetOhlcvCache(0);
    miOhlcv.mockReset();
  });

  it('answers from the index and never asks GeckoTerminal or CoinGecko', async () => {
    miOhlcv.mockResolvedValue(indexAnswer(ROWS));
    const f = vi.fn() as unknown as typeof fetch;
    const out = await handleOhlcv(input(q({ token: 'quote' }), f));
    expect(JSON.parse(out.body).data.attributes.ohlcv_list).toEqual(ROWS);
    expect(f).not.toHaveBeenCalled();
    expect(miOhlcv.mock.calls[0]![0].query.token).toBe('quote');
  });

  it('draws an empty chart, not an invented one, when the index has nothing or fails', async () => {
    miOhlcv.mockResolvedValueOnce({ status: 404, headers: {}, body: '{}' });
    expect(JSON.parse((await handleOhlcv(input(q(), vi.fn() as never))).body).data.attributes.ohlcv_list).toEqual([]);
    miOhlcv.mockRejectedValueOnce(new Error('down'));
    expect(JSON.parse((await handleOhlcv(input(q(), vi.fn() as never))).body).data.attributes.ohlcv_list).toEqual([]);
  });

  it('refuses a malformed request', async () => {
    expect((await handleOhlcv(input(q({ tf: 'week' }), vi.fn() as never))).status).toBe(400);
    expect((await handleOhlcv(input(q({ pool: 'x' }), vi.fn() as never))).status).toBe(400);
  });
});
