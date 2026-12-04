import { describe, expect, it } from 'vitest';
import { bboMid, createHlStream, fundingView, parseBook, parseCandles, parseMarkets, sortMarkets } from './hyperliquid';

// The shape Hyperliquid's info API answered on 2026-11-30 (trimmed).
const META = [
  {
    universe: [
      { name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 56 },
      { name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 55 },
      { name: 'OLD', szDecimals: 0, maxLeverage: 3, isDelisted: true },
      { name: 'NOPX', szDecimals: 1, maxLeverage: 5 },
    ],
  },
  [
    { dayNtlVlm: '4379074733.20', funding: '0.0000047853', markPx: '58407.0', midPx: '58392.5', openInterest: '36977.9969', oraclePx: '58425.0', prevDayPx: '60641.0' },
    { dayNtlVlm: '1000', funding: '-0.00001', markPx: '2000', midPx: null, openInterest: '10', oraclePx: '2001', prevDayPx: '1900' },
    { markPx: '1', prevDayPx: '1' },
    { markPx: '0', prevDayPx: '1' },
  ],
];

describe('Hyperliquid markets', () => {
  it('reads every live market and leaves out delisted ones and ones with no price', () => {
    const m = parseMarkets(META);
    expect(m.map((x) => x.coin)).toEqual(['BTC', 'ETH']);
    expect(m[0]).toMatchObject({ asset: 0, maxLeverage: 40, markPx: 58407, midPx: 58392.5 });
    expect(m[0]!.change24h).toBeCloseTo(((58407 - 60641) / 60641) * 100);
    expect(m[0]!.openInterestUsd).toBeCloseTo(36977.9969 * 58407);
    expect(m[1]!.asset).toBe(1);
    expect(m[1]!.midPx).toBeNull();
  });

  it('survives a broken answer', () => {
    expect(parseMarkets(null)).toEqual([]);
    expect(parseMarkets([{}, []])).toEqual([]);
  });

  it('sorts by volume, gainers and losers', () => {
    const m = parseMarkets(META);
    expect(sortMarkets(m, 'volume')[0]!.coin).toBe('BTC');
    expect(sortMarkets(m, 'gainers')[0]!.coin).toBe('ETH');
    expect(sortMarkets(m, 'losers')[0]!.coin).toBe('BTC');
  });

  it('shows funding per hour and per year', () => {
    expect(fundingView(0.0001)).toEqual({ hourlyPct: 0.01, yearlyPct: 0.0001 * 24 * 365 * 100 });
    expect(fundingView(null)).toBeNull();
  });
});

describe('candles and the order book', () => {
  it('reads candles oldest first and drops impossible ones', () => {
    const c = parseCandles([
      { t: 2000, o: '2', h: '3', l: '1', c: '2.5', v: '10' },
      { t: 1000, o: '1', h: '2', l: '0.5', c: '1.5', v: '5' },
      { t: 3000, o: '1', h: '1', l: '2', c: '1', v: '1' },
    ]);
    expect(c.map((x) => x.time)).toEqual([1000, 2000]);
  });

  it('reads the book with the best prices first', () => {
    const b = parseBook({ coin: 'BTC', time: 5, levels: [[{ px: '99', sz: '1', n: 2 }, { px: '100', sz: '2', n: 1 }], [{ px: '102', sz: '1', n: 1 }, { px: '101', sz: '1', n: 1 }]] });
    expect(b?.bids.map((l) => l.px)).toEqual([100, 99]);
    expect(b?.asks.map((l) => l.px)).toEqual([101, 102]);
    expect(parseBook({ coin: 'BTC' })).toBeNull();
  });
});

describe('live trades', () => {
  it('reads Hyperliquid trades: B is a buy, A a sell, malformed ones dropped', async () => {
    const { parseTrades } = await import('./hyperliquid');
    expect(parseTrades([
      { coin: 'BTC', side: 'B', px: '60000.5', sz: '0.01', time: 1, tid: 7 },
      { coin: 'BTC', side: 'A', px: '59999', sz: '0.2', time: 2, hash: '0xab' },
      { coin: 'BTC', side: 'X', px: '1', sz: '1', time: 3 },
      { coin: 'BTC', side: 'B', px: '0', sz: '1', time: 4 },
    ])).toEqual([
      { side: 'buy', px: 60000.5, sz: 0.01, time: 1, id: '7' },
      { side: 'sell', px: 59999, sz: 0.2, time: 2, id: '0xab' },
    ]);
    expect(parseTrades({})).toEqual([]);
  });
});

describe('live price of one market', () => {
  it('is the middle of the best bid and ask, or the one side there is', () => {
    expect(bboMid({ coin: 'BTC', bbo: [{ px: '100', sz: '1', n: 1 }, { px: '102', sz: '1', n: 1 }] })).toBe(101);
    expect(bboMid({ coin: 'BTC', bbo: [null, { px: '102', sz: '1', n: 1 }] })).toBe(102);
    expect(bboMid({ coin: 'BTC', bbo: [null, null] })).toBeNull();
    expect(bboMid(null)).toBeNull();
  });

  it('subscribes to bbo for the coin and hands over the mid', () => {
    const sent: unknown[] = [];
    let sock: { onopen?: () => void; onmessage?: (e: { data: string }) => void; readyState: number } | null = null;
    class FakeWs {
      readyState = 1;
      onopen?: () => void;
      onmessage?: (e: { data: string }) => void;
      constructor() {
        sock = this;
      }
      send(m: string) {
        sent.push(JSON.parse(m));
      }
      close() {}
    }
    const s = createHlStream({ WebSocketImpl: FakeWs as unknown as typeof WebSocket });
    const got: number[] = [];
    s.onPrice('ETH', (p) => got.push(p));
    sock!.onopen!();
    expect(sent).toContainEqual({ method: 'subscribe', subscription: { type: 'bbo', coin: 'ETH' } });
    sock!.onmessage!({ data: JSON.stringify({ channel: 'bbo', data: { coin: 'ETH', time: 1, bbo: [{ px: '10', sz: '1', n: 1 }, { px: '12', sz: '1', n: 1 }] } }) });
    sock!.onmessage!({ data: JSON.stringify({ channel: 'bbo', data: { coin: 'BTC', time: 1, bbo: [{ px: '1', sz: '1', n: 1 }, null] } }) });
    expect(got).toEqual([11]);
    s.close();
  });
});
