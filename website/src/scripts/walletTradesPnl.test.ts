import { describe, expect, it } from 'vitest';
import type { TradeRow } from './walletTrades';
import { positions, totals, tradeHistory } from './walletTradesPnl';

const row = (kind: 'bought' | 'sold', mint: string, valueUsd: number | null, time: number): TradeRow => ({
  signature: `${kind}${mint}${time}`,
  time,
  ok: true,
  read: true,
  kind,
  token: { mint, symbol: mint.toUpperCase(), amount: 1 },
  quote: null,
  price: { usd: null, inQuote: null, valueUsd },
  gained: [],
  spent: [],
});

describe('trade positions', () => {
  it('works out profit for a held token and a closed one', () => {
    const rows = [row('bought', 'aaa', 100, 1), row('bought', 'bbb', 50, 2), row('sold', 'bbb', 40, 3)];
    const held = new Map([['aaa', { amount: 10, price: 15, icon: null, symbol: 'AAA', name: 'Aaa' }]]);
    const [a, b] = positions(rows, held);
    expect(a).toMatchObject({ mint: 'aaa', open: true, valueNow: 150, pnl: 50, pnlPct: 50 });
    expect(b).toMatchObject({ mint: 'bbb', open: false, valueNow: 0, pnl: -10, pnlPct: -20 });
    expect(totals([a, b])).toEqual({ pnl: 40, cost: 150 });
  });

  it('shows no profit when a trade had no dollar figure, and skips sell-only tokens', () => {
    const list = positions([row('bought', 'ccc', null, 1), row('sold', 'ddd', 5, 2)], new Map());
    expect(list.map((p) => p.mint)).toEqual(['ccc']);
    expect(list[0].pnl).toBeNull();
  });
});

describe('Aretia swaps on BNB, Ethereum and Polygon', () => {
  const swap = (over: Partial<import('./walletTradesPnl').EvmSwap>) => ({ id: 'x', at: 1_700_000_000_000, chain: 'bnb', status: 'confirmed', fromSymbol: 'USDT', toSymbol: 'CAKE', amountIn: '20', expectedOut: '10', fromAddress: '0x55d398326f99059fF775485246999027B3197955', toAddress: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', ...over });
  it('a dollar-coin buy and sell give dollar values; a coin-to-token swap has none', async () => {
    const { evmTradeRows, positions: pos } = await import('./walletTradesPnl');
    const rows = evmTradeRows([
      swap({ id: 'a' }),
      swap({ id: 'b', fromSymbol: 'CAKE', toSymbol: 'USDT', amountIn: '4', expectedOut: '12', fromAddress: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', toAddress: '0x55d398326f99059fF775485246999027B3197955' }),
      swap({ id: 'c', fromSymbol: 'BNB', toSymbol: 'ETH', fromAddress: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', toAddress: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8' }),
      swap({ id: 'd', status: 'failed' }),
    ]);
    expect(rows.map((r) => [r.kind, r.token?.mint, r.price.valueUsd])).toEqual([
      ['bought', 'bnb:0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82', 20],
      ['sold', 'bnb:0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82', 12],
      ['bought', 'bnb:0x2170ed0880ac9a755fd29b2688956bd959f933f8', null],
      ['sold', 'bnb:native', null],
    ]);
    const held = new Map([['bnb:0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82', { amount: 6, price: 3, icon: null, symbol: 'CAKE', name: 'Cake' }]]);
    const cake = pos(rows, held).find((p) => p.symbol === 'CAKE')!;
    expect(cake).toMatchObject({ open: true, valueNow: 18, pnl: 10 });
  });
});

describe('average entry', () => {
  it('is dollars paid over tokens got, across priced buys, with buy times kept', () => {
    const r = (t: number, v: number, amt: number): TradeRow => ({ ...row('bought', 'eee', v, t), token: { mint: 'eee', symbol: 'EEE', amount: amt } });
    const [p] = positions([r(5, 100, 10), r(2, 200, 10)], new Map());
    expect(p.avgEntry).toBe(15);
    expect(p.buys).toEqual([2, 5]);
  });
});

describe('trade history', () => {
  it('lists each buy and sell, newest first, with a buy\'s change in value', () => {
    const held = new Map([['aaa', { amount: 1, price: 150, icon: null, symbol: 'AAA', name: 'A' }]]);
    const h = tradeHistory([row('bought', 'aaa', 100, 1), row('sold', 'bbb', 40, 3), { ...row('bought', 'ccc', 5, 2), ok: false }], held);
    expect(h.map((i) => i.kind + i.mint)).toEqual(['soldbbb', 'boughtaaa']);
    expect(h[1]).toMatchObject({ valueUsd: 100, valueNow: 150, change: 50, changePct: 50 });
    expect(h[0]).toMatchObject({ valueUsd: 40, valueNow: null, change: null });
  });
});
