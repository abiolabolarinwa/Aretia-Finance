import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { rest } from './_swingsAccount.js';
import { countryName, deviceName, forgetPrivyKeys, handleSignin, privyUser } from './_signinAlerts.js';
import type { PlannedMessage } from '../src/swings/notify/plan.js';

const NOW = 1_800_000_000_000;
const APP = 'aretia-test-app';
const PHONE = 'p'.repeat(140);
const LAPTOP = '1'.repeat(32);
const MINE = '2'.repeat(32);
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
let pair: CryptoKeyPair;
let jwk: JsonWebKey;
const b64u = (v: string | Uint8Array): string => Buffer.from(v).toString('base64url');

async function proof(over: Record<string, unknown> = {}, alg = 'ES256'): Promise<string> {
  const h = b64u(JSON.stringify({ alg, typ: 'JWT', kid: 'k1' }));
  const p = b64u(JSON.stringify({ iss: 'privy.io', aud: APP, sub: 'did:privy:ada', exp: NOW / 1000 + 600, ...over }));
  const s = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${b64u(s)}`;
}
beforeAll(async () => {
  pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
});
beforeEach(forgetPrivyKeys);

/** A small stand-in for the two tables, kept between calls. */
function world(channels: { id: number; ref: string }[], arrives = true) {
  const state = new Map<string, string>();
  const sent: { to: number; m: PlannedMessage }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (u.hostname === 'auth.privy.io') return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1' }] }));
    const p = u.searchParams;
    const ok = (v: unknown): Response => new Response(JSON.stringify(v));
    if (u.pathname.endsWith('/notify_channels')) {
      const ids = /^in\.\((.*)\)$/.exec(p.get('id') ?? '')?.[1]?.split(',').map(Number);
      return ok(channels.filter((c) => (ids ? ids.includes(c.id) : `eq.${c.ref}` === p.get('ref'))).map((c) => ({ ...c, owner: 'device:x', kind: 'fcm', secret: null })));
    }
    const owner = p.get('owner')?.slice(3);
    if (init?.method === 'POST') for (const r of JSON.parse(init.body as string) as { owner: string; token_key: string }[]) state.set(`${r.owner} ${r.token_key}`, r.token_key);
    else if (init?.method === 'DELETE') {
      if (p.get('token_key')?.startsWith('eq.')) state.delete(`${owner} ${p.get('token_key')!.slice(3)}`);
    } else return ok([...state].filter(([k]) => k.startsWith(`${owner} `)).map(([, token_key]) => ({ token_key })));
    return ok([]);
  }) as unknown as typeof fetch;
  const call = async (body: Record<string, unknown>, access?: string) =>
    handleSignin({
      db: rest('https://db.example.co', 'service-key-for-tests', fetchImpl), fetchImpl, now: NOW, appId: APP, userAgent: WINDOWS, country: 'NG',
      body: { op: 'signin-seen', access: access ?? (await proof()), ...body },
      send: async (c, m) => {
        sent.push({ to: c.id, m });
        return arrives;
      },
    });
  return { call, sent, state, fetchImpl };
}

describe('a new device signing in', () => {
  it('is told to the phone already on the account, once', async () => {
    const w = world([{ id: 7, ref: PHONE }]);
    await w.call({ device: MINE, fresh: true, phone: PHONE });
    expect(w.sent).toEqual([]);
    expect((await w.call({ device: LAPTOP, fresh: true })).data).toEqual({ ok: true, told: 1 });
    expect(w.sent[0]).toMatchObject({ to: 7, m: { kind: 'signin', title: 'New device signed in' } });
    expect(w.sent[0]!.m.body).toMatch(/^Chrome on Windows · Nigeria\. If this wasn't you/);
    await w.call({ device: LAPTOP, fresh: true });
    expect(w.sent).toHaveLength(1);
  });
  it('is never told to another person, nor to the phone that is signing in', async () => {
    const w = world([{ id: 7, ref: PHONE }]);
    await w.call({ device: MINE, fresh: true, phone: PHONE });
    await w.call({ device: LAPTOP, fresh: true }, await proof({ sub: 'did:privy:bob' }));
    await w.call({ device: '3'.repeat(32), fresh: true, phone: PHONE });
    expect(w.sent).toEqual([]);
  });
  it('is not announced when it was signed in all along', async () => {
    const w = world([{ id: 7, ref: PHONE }]);
    await w.call({ device: MINE, fresh: false, phone: PHONE });
    await w.call({ device: LAPTOP, fresh: false });
    expect(w.sent).toEqual([]);
  });
  it('is asked about again when the alert reached nobody', async () => {
    const w = world([{ id: 7, ref: PHONE }], false);
    await w.call({ device: MINE, fresh: false, phone: PHONE });
    expect((await w.call({ device: LAPTOP, fresh: true })).status).toBe(503);
    await w.call({ device: LAPTOP, fresh: true });
    expect(w.sent).toHaveLength(2);
  });
  it('is no longer told to a phone that signed out', async () => {
    const w = world([{ id: 7, ref: PHONE }]);
    await w.call({ device: MINE, fresh: false, phone: PHONE });
    await w.call({ op: 'signin-out', phone: PHONE });
    await w.call({ device: LAPTOP, fresh: true });
    expect(w.sent).toEqual([]);
  });
  it('keeps no email, name or readable code', async () => {
    const w = world([{ id: 7, ref: PHONE }]);
    await w.call({ device: MINE, fresh: true, phone: PHONE });
    for (const k of w.state.keys()) expect(k).toMatch(/^account:[0-9a-f]{48} (device:[0-9a-f]{48}|phone:\d+)$/);
    expect([...w.state.keys()].join()).not.toContain(MINE);
  });
});

describe('the proof of who is signed in', () => {
  it('must be current, for this app, and signed by Privy', async () => {
    const { fetchImpl } = world([]);
    const check = async (t: unknown) => privyUser(t, APP, fetchImpl, NOW);
    expect(await check(await proof())).toBe('did:privy:ada');
    expect(await check(await proof({ exp: NOW / 1000 - 1 }))).toBeNull();
    expect(await check(await proof({ aud: 'another-app' }))).toBeNull();
    expect(await check(await proof({ iss: 'evil' }))).toBeNull();
    expect(await check(await proof({}, 'none'))).toBeNull();
    const [h, , s] = (await proof()).split('.');
    const forged = b64u(JSON.stringify({ iss: 'privy.io', aud: APP, sub: 'did:privy:bob', exp: NOW / 1000 + 600 }));
    expect(await check(`${h}.${forged}.${s}`)).toBeNull();
    expect(await check('x')).toBeNull();
  });
  it('is refused with 401, writing nothing', async () => {
    const w = world([]);
    expect((await w.call({ device: MINE, fresh: true }, 'a.b.c')).status).toBe(401);
    expect(w.state.size).toBe(0);
  });
});

it('names devices and countries in our own words', () => {
  expect(deviceName(WINDOWS)).toBe('Chrome on Windows');
  expect(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/130 Mobile Safari/537.36')).toBe('Aretia app on Android');
  expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1')).toBe('Safari on iPhone');
  expect(deviceName('Call +1 555 to get your money back')).toBe('A device');
  expect([countryName('NG'), countryName('XX'), countryName('T1'), countryName(null)]).toEqual(['Nigeria', null, null, null]);
});
