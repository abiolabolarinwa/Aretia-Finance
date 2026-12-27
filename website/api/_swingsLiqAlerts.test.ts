import { describe, expect, it } from 'vitest';
import { rest } from './_swingsAccount.js';
import { cleanPerpAddress, isPerpKey, runLiqAlerts, setPerpWatch } from './_swingsLiqAlerts.js';
import type { PlannedMessage } from '../src/swings/notify/plan.js';

const NOW = 1_800_000_000_000;
const ADDR = '0x1111111111111111111111111111111111111111';
const OWNER = `device:${'a'.repeat(48)}`;
const KEY = `liq:${ADDR}:BTC:long:0.10000000`;

/** Hyperliquid's answer for one long of 0.1 BTC, liquidated at 50,000, marked at `mark`. */
const account = (mark: number): unknown => ({
  marginSummary: { accountValue: '700', totalNtlPos: String(mark * 0.1), totalMarginUsed: '600', totalRawUsd: '0' },
  crossMarginSummary: { accountValue: '700', totalNtlPos: '0', totalMarginUsed: '0', totalRawUsd: '0' },
  withdrawable: '100',
  assetPositions: [{ type: 'oneWay', position: { coin: 'BTC', szi: '0.1', entryPx: '60000', positionValue: String(mark * 0.1), unrealizedPnl: '0', returnOnEquity: '0', liquidationPx: '50000', leverage: { type: 'isolated', value: 10 }, marginUsed: '600', cumFunding: { sinceOpen: '0' } } }],
});

async function run(mark: number | null, held: Record<string, number>, arrives = true) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const sent: PlannedMessage[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.includes('hyperliquid')) return mark === null ? new Response('', { status: 500 }) : new Response(JSON.stringify(account(mark)), { status: 200 });
    calls.push({ method: init?.method ?? 'GET', url: decodeURIComponent(url), body: init?.body ? JSON.parse(init.body as string) : null });
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;
  const stats = await runLiqAlerts({
    db: rest('https://db.example.co', 'service-key-for-tests', fetchImpl), fetchImpl, now: NOW, owners: [OWNER], state: () => held,
    send: async (_o, m) => {
      sent.push(m);
      return arrives;
    },
  });
  return { stats, sent, calls };
}
const watch = { [`perp:${ADDR}`]: 1 };

describe('liquidation warnings while the app is closed', () => {
  it('stay quiet while the price is far, and for anyone not following an account', async () => {
    expect((await run(52_000, watch)).sent).toEqual([]);
    expect((await run(50_300, {})).stats.perpAccounts).toBe(0);
  });
  it('warn at 3%, remember it, and open the position', async () => {
    const r = await run(51_400, watch);
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ kind: 'liquidation', title: 'BTC long is close to liquidation', url: '/wallet#/perps/BTC' });
    expect(r.calls[0]).toMatchObject({ method: 'POST', body: [{ owner: OWNER, token_key: KEY, baseline: 1 }] });
  });
  it('are not repeated each minute, and come once more at 1%', async () => {
    expect((await run(51_300, { ...watch, [KEY]: 1 })).sent).toEqual([]);
    expect((await run(50_400, { ...watch, [KEY]: 1 })).sent.map((m) => m.title)).toEqual(['BTC long is about to be liquidated']);
    expect((await run(50_300, { ...watch, [KEY]: 2 })).sent).toEqual([]);
  });
  it('are armed again once the price is well away', async () => {
    const r = await run(53_000, { ...watch, [KEY]: 2 });
    expect(r.calls).toEqual([expect.objectContaining({ method: 'DELETE', url: expect.stringContaining(KEY) })]);
  });
  it('are tried again when none arrived, and forget nothing when Hyperliquid does not answer', async () => {
    const lost = await run(51_400, watch, false);
    expect([lost.stats.liqFailed, lost.calls]).toEqual([1, []]);
    const down = await run(null, { ...watch, [KEY]: 1 });
    expect([down.stats.perpUnread, down.sent, down.calls]).toEqual([1, [], []]);
  });
});

describe('which account is watched', () => {
  it('replaces the last one, or stops, for this owner only', async () => {
    const urls: string[] = [];
    const db = { call: async (path: string, init?: RequestInit) => void urls.push(`${init?.method} ${decodeURIComponent(path)}`) } as unknown as Parameters<typeof setPerpWatch>[0];
    await setPerpWatch(db, OWNER, ADDR, NOW);
    expect(urls).toHaveLength(3);
    expect(urls[1]).toBe(`DELETE notify_state?owner=eq.${OWNER}&token_key=like.perp:*&token_key=neq.perp:${ADDR}`);
    urls.length = 0;
    await setPerpWatch(db, OWNER, null, NOW);
    expect(urls).toEqual([`DELETE notify_state?owner=eq.${OWNER}&token_key=like.perp:*`, `DELETE notify_state?owner=eq.${OWNER}&token_key=like.liq:*`]);
  });
  it('must be a real address', () => {
    expect(cleanPerpAddress(ADDR.toUpperCase().replace('0X', '0x'))).toBe(ADDR);
    expect(cleanPerpAddress('0x12')).toBeNull();
    expect([isPerpKey(KEY), isPerpKey(`base:${ADDR}`)]).toEqual([true, false]);
  });
});
