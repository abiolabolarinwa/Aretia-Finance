import { describe as group, expect, it } from 'vitest';
import { dayLabel, describe, matches } from './walletActivityFeed';
import type { TradeRow } from './walletTrades';

const fmt = { formatAmount: (n: number) => String(n), formatUsd: (n: number) => `$${n}` };
const base = (over: Partial<TradeRow>): TradeRow =>
  ({ signature: 's', time: 0, ok: true, read: true, kind: 'bought', token: { mint: 'M', symbol: 'BONK', amount: 100 }, quote: { mint: 'Q', symbol: 'SOL', amount: 1 }, price: { usd: 0.5, inQuote: null, valueUsd: 50 }, gained: [], spent: [], ...over }) as TradeRow;

group('the Activity feed', () => {
  it('sorts rows into the filters', () => {
    expect(matches(base({ kind: 'bought' }), 'buys')).toBe(true);
    expect(matches(base({ kind: 'sold' }), 'buys')).toBe(false);
    expect(matches(base({ kind: 'received' }), 'in')).toBe(true);
    expect(matches(base({ kind: 'sent' }), 'out')).toBe(true);
    expect(matches(base({ ok: false, kind: 'bought' }), 'buys')).toBe(false);
    expect(matches(base({ ok: false }), 'failed')).toBe(true);
    expect(matches(base({}), 'all')).toBe(true);
  });

  it('says a buy plainly, with the price each, what was paid and the value, and links the token', () => {
    const s = describe(base({}), fmt);
    expect(s).toMatchObject({ tone: 'buy', title: 'Bought 100 BONK', value: '$50', token: { mint: 'M', symbol: 'BONK' } });
    expect(s.sub).toBe('$0.5 each · Paid 1 SOL');
  });

  it('says a failed one failed and links nothing', () => {
    expect(describe(base({ ok: false }), fmt)).toMatchObject({ tone: 'fail', token: null });
  });

  it('groups by day: today, yesterday, then dates', () => {
    const now = new Date(2026, 10, 29, 12).getTime();
    expect(dayLabel(now / 1000 - 3600, now)).toBe('Today');
    expect(dayLabel(now / 1000 - 86_400, now)).toBe('Yesterday');
    expect(dayLabel(null, now)).toBe('Date unknown');
    expect(dayLabel(new Date(2026, 10, 20).getTime() / 1000, now)).not.toMatch(/Today|Yesterday/);
  });
});
