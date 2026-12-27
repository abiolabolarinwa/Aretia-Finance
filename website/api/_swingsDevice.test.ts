import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetRateLimit } from './_rpcProxy.js';
import { resetBudgets } from './_limits.js';
import { cleanDeviceFavourites, handleAlertsRun, handleNotify, type NotifyEnv, type NotifyInput } from './_swingsNotify.js';
import { deviceOwner, isDeviceOwner } from '../src/swings/notify/device.js';
import { forgetAccessToken } from '../src/swings/notify/fcm.js';

const NOW = 1_800_000_000_000;
const PHONE = 'a'.repeat(140);
const FAV = '0x2222222222222222222222222222222222222222';
let FCM = '';
interface Call { method: string; url: string; body: Record<string, unknown> | Record<string, unknown>[] | null }

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const label = 'PRIVATE KEY';
  FCM = JSON.stringify({ project_id: 'aretia-test', client_email: 'x@aretia-test.example', private_key: `-----BEGIN ${label}-----\n${der}\n-----END ${label}-----` });
});
beforeEach(() => {
  resetRateLimit();
  resetBudgets();
  forgetAccessToken();
});

function fake(routes: [RegExp, () => unknown][]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    let body: Call['body'] = null;
    try {
      body = init?.body ? (JSON.parse(init.body as string) as Call['body']) : null;
    } catch {
      // the Google sign-in form is not JSON
    }
    const c: Call = { method: init?.method ?? 'GET', url: decodeURIComponent(url), body };
    calls.push(c);
    for (const [re, h] of routes) if (re.test(`${c.method} ${c.url}`)) {
      const out = h();
      return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
    }
    if (new URL(url).hostname === 'oauth2.googleapis.com') return new Response('{"access_token":"t","expires_in":3600}', { status: 200 });
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, find: (re: RegExp) => calls.filter((c) => re.test(`${c.method} ${c.url}`)) };
}
const env = (): NotifyEnv => ({ SUPABASE_URL: 'https://db.example.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key-for-tests', CRON_SECRET: 'cron-secret', FCM_SERVICE_ACCOUNT: FCM });
const input = (over: Partial<NotifyInput> & { fetchImpl: typeof fetch }): NotifyInput => ({ method: 'POST', origin: 'https://aretiafinance.com', authorization: null, ip: '9.9.9.9', query: {}, body: {}, env: env(), now: NOW, ...over });
const SEND = /POST .*fcm\.googleapis\.com\/v1/;

describe('a phone with the app and no wallet', () => {
  const body = { op: 'device-subscribe', token: PHONE, favourites: [{ chain: 'base', address: FAV, symbol: 'AAA' }, { chain: 'nope', address: FAV, symbol: 'X' }] };

  it('is kept after Firebase says it is real, with its watchlist, and nothing is sent to it', async () => {
    const f = fake([[/GET .*notify_channels/, () => []], [/POST .*notify_channels/, () => [{ id: 9 }]], [SEND, () => ({})]]);
    const out = await handleNotify(input({ fetchImpl: f.fetchImpl, body }));
    expect([out.status, JSON.parse(out.body)]).toEqual([200, { id: 9 }]);
    expect(f.find(SEND)[0]!.body).toMatchObject({ validate_only: true });
    const owner = await deviceOwner(PHONE);
    expect(f.find(/POST .*notify_channels/)[0]!.body).toMatchObject({ owner, kind: 'fcm', ref: PHONE });
    expect(f.find(/POST .*user_favourites/)[0]!.body).toEqual([expect.objectContaining({ owner, chain: 'base', address: FAV })]);
    expect(owner.length).toBeLessThanOrEqual(80);
  });
  it('is refused when Firebase does not know it', async () => {
    const f = fake([[/GET .*notify_channels/, () => []], [SEND, () => new Response('{}', { status: 404 })]]);
    expect((await handleNotify(input({ fetchImpl: f.fetchImpl, body }))).status).toBe(400);
    expect(f.find(/POST .*notify_channels/)).toHaveLength(0);
  });
  it('is left alone when it is already linked to a wallet', async () => {
    const f = fake([[/GET .*notify_channels/, () => [{ id: 3, owner: `evm:${FAV}` }]]]);
    expect(JSON.parse((await handleNotify(input({ fetchImpl: f.fetchImpl, body }))).body)).toEqual({ linked: true });
    expect(f.find(/^(POST|DELETE) https:\/\/db/)).toHaveLength(0);
  });
  it('can stop its alerts, touching only its own rows', async () => {
    const f = fake([]);
    expect((await handleNotify(input({ fetchImpl: f.fetchImpl, body: { op: 'device-unsubscribe', token: PHONE } }))).status).toBe(200);
    const owner = await deviceOwner(PHONE);
    const gone = f.find(/^DELETE/);
    expect(gone.length).toBeGreaterThan(0);
    for (const c of gone) expect(c.url).toContain(`owner=eq.${owner}`);
  });
  it('gets price moves of its watchlist from the scheduled check, while the app is closed', async () => {
    const owner = await deviceOwner(PHONE);
    const f = fake([
      [/GET .*notify_channels/, () => [{ id: 9, owner, kind: 'fcm', ref: PHONE, secret: null }]],
      [/GET .*user_favourites/, () => [{ owner, chain: 'base', address: FAV, symbol: 'AAA', icon: null }]],
      [/GET .*notify_state/, () => [{ owner, token_key: `base:${FAV}`, baseline: 1 }]],
      [/GET .*dexscreener.*base/, () => [{ chainId: 'base', pairAddress: '0x3333333333333333333333333333333333333333', baseToken: { address: FAV, symbol: 'AAA', name: 'Aaa' }, quoteToken: { symbol: 'WETH' }, priceUsd: '1.20', liquidity: { usd: 90_000 }, pairCreatedAt: NOW - 86_400_000 }]],
      [SEND, () => ({})],
    ]);
    const out = JSON.parse((await handleAlertsRun(input({ fetchImpl: f.fetchImpl, method: 'GET', authorization: 'Bearer cron-secret' }))).body) as Record<string, number>;
    expect(out).toMatchObject({ owners: 1, tokens: 4, sent: 1, failed: 0 });
    expect(f.find(SEND)[0]!.body).toMatchObject({ message: { token: PHONE, notification: { title: 'AAA ▲ +20.0%' } } });
  });
  it('keeps the perps account it follows when the price alerts tidy up', async () => {
    const owner = await deviceOwner(PHONE);
    const f = fake([
      [/GET .*notify_channels/, () => [{ id: 9, owner, kind: 'fcm', ref: PHONE, secret: null }]],
      [/GET .*notify_state/, () => [{ owner, token_key: `perp:${FAV}`, baseline: 1 }, { owner, token_key: 'base:0xgone', baseline: 1 }]],
      [/hyperliquid/, () => new Response('', { status: 500 })],
    ]);
    const out = JSON.parse((await handleAlertsRun(input({ fetchImpl: f.fetchImpl, method: 'GET', authorization: 'Bearer cron-secret' }))).body) as Record<string, number>;
    expect(out).toMatchObject({ perpAccounts: 1, perpUnread: 1 });
    const gone = f.find(/DELETE .*notify_state/).map((c) => c.url).join(' ');
    expect(gone).toContain('base:0xgone');
    expect(gone).not.toContain('perp:');
  });
  it('says why a send failed', async () => {
    const owner = await deviceOwner(PHONE);
    const f = fake([
      [/GET .*notify_channels/, () => [{ id: 9, owner, kind: 'fcm', ref: PHONE, secret: null }]],
      [/pools\/trending/, () => ({ data: { ranked: [{ chain: 'base', base: { address: FAV, symbol: 'AAA', logo: 'https://cdn.example/a.png' }, changePct: { h1: 20, h24: 30 } }] } })],
      [SEND, () => new Response('{"error":{"details":[{"errorCode":"SENDER_ID_MISMATCH"}]}}', { status: 403 })],
    ]);
    const out = JSON.parse((await handleAlertsRun(input({ fetchImpl: f.fetchImpl, method: 'GET', authorization: 'Bearer cron-secret' }))).body) as { reasons: unknown };
    expect(out.reasons).toEqual({ 'firebase 403 SENDER_ID_MISMATCH': 1 });
  });
  it('checks the watchlist it sends', () => {
    expect(cleanDeviceFavourites('x')).toEqual([]);
    expect(cleanDeviceFavourites([{ chain: 'base', address: 'bad', symbol: 'A' }, null])).toEqual([]);
    expect(isDeviceOwner(`evm:${FAV}`)).toBe(false);
  });
});
