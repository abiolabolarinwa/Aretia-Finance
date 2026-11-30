import { describe, expect, it } from 'vitest';
import { isHlAddress, parseAccount, parseFills, parseOpenOrders, pnlAt } from './hyperliquid';

// Shapes Hyperliquid's info API answered on 2026-11-30 (trimmed).
const STATE = {
  marginSummary: { accountValue: '1000.5', totalMarginUsed: '120', totalNtlPos: '0', totalRawUsd: '1000.5' },
  withdrawable: '880.5',
  time: 1796065449533,
  assetPositions: [
    {
      type: 'oneWay',
      position: { coin: 'BTC', szi: '0.01', entryPx: '58000', positionValue: '583', unrealizedPnl: '3', returnOnEquity: '0.05', liquidationPx: '40000', leverage: { type: 'cross', value: 5 }, marginUsed: '116.6', cumFunding: { sinceOpen: '0.2' } },
    },
    { type: 'oneWay', position: { coin: 'ETH', szi: '-1.5', entryPx: '1700', positionValue: '2440', unrealizedPnl: '109', returnOnEquity: '0.2', liquidationPx: null, leverage: { type: 'isolated', value: 3 }, marginUsed: '850' } },
    { type: 'oneWay', position: { coin: 'ZERO', szi: '0', entryPx: '1' } },
  ],
};

describe('a Hyperliquid account', () => {
  it('reads value, free margin and open positions, long and short', () => {
    const a = parseAccount(STATE)!;
    expect(a).toMatchObject({ accountValue: 1000.5, withdrawable: 880.5, marginUsed: 120 });
    expect(a.positions.map((p) => [p.coin, p.side])).toEqual([
      ['BTC', 'long'],
      ['ETH', 'short'],
    ]);
    expect(a.positions[0]).toMatchObject({ entryPx: 58000, liquidationPx: 40000, leverage: { type: 'cross', value: 5 }, roePct: 5, fundingSinceOpen: -0.2 });
    expect(a.positions[1]!.liquidationPx).toBeNull();
  });

  it('works out profit and loss at a price, for longs and shorts', () => {
    const [btc, eth] = parseAccount(STATE)!.positions;
    expect(pnlAt(btc!, 59000)).toBeCloseTo(10);
    expect(pnlAt(eth!, 1600)).toBeCloseTo(150);
  });

  it('reads open orders and trades, newest first', () => {
    const o = parseOpenOrders([
      { coin: 'BTC', side: 'B', limitPx: '57000', sz: '0.01', origSz: '0.01', oid: 1, orderType: 'Limit', reduceOnly: false, isTrigger: false, triggerPx: '0.0', timestamp: 10 },
      { coin: 'ETH', side: 'A', limitPx: '1500', sz: '1', oid: 2, orderType: 'Stop Market', isTrigger: true, triggerPx: '1550', triggerCondition: 'Price below 1550', timestamp: 20 },
    ]);
    expect(o.map((x) => x.oid)).toEqual([2, 1]);
    expect(o[0]).toMatchObject({ side: 'sell', trigger: { px: 1550 } });
    expect(o[1]!.trigger).toBeNull();
    const f = parseFills([{ coin: 'ETH', px: '1628.0', sz: '2.25', side: 'B', dir: 'Open Long', closedPnl: '0.0', fee: '0.57', time: 5, hash: '0xabc' }]);
    expect(f[0]).toMatchObject({ side: 'buy', dir: 'Open Long', size: 2.25, fee: 0.57 });
  });

  it('only takes a real Hyperliquid address', () => {
    expect(isHlAddress('0xf5d81a135f756ca16544e53c20fc20643ec3ad53')).toBe(true);
    expect(isHlAddress('0x123')).toBe(false);
    expect(isHlAddress('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')).toBe(false);
  });
});
