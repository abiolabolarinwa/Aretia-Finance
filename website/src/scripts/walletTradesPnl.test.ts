import { describe, expect, it } from 'vitest';
import type { TradeRow } from './walletTrades';
import { positions, totals } from './walletTradesPnl';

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
