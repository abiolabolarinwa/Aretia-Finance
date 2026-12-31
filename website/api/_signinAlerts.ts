/**
 * "New device signed in" (owner 2026-12-31): when someone signs in to an Aretia account with email or Google on a device it has not been
 * used on before, the account's other phones are told.
 *
 *   { op: 'signin-seen', access, device, fresh, phone? }   this device is signed in; `fresh` when the person has just signed in by hand
 *   { op: 'signin-out', access, phone }                    this phone is signing out: it no longer hears about the account
 *
 * `access` is Privy's own signed proof of who is signed in, checked here against Privy's public keys, so nobody can add a device or a
 * phone to someone else's account. Kept in notify_state under an owner of its own, all of it hashed or a number:
 *   account:<hash of the Privy user>   device:<hash of the device's random code>   phone:<number of its row in notify_channels>
 * The email is never read or kept. The device is described from the request itself (browser, system, country), never from text the page
 * sends, so a stranger cannot put words into the notification.
 */
import type { Rest } from './_swingsAccount.js';
import type { PlannedMessage } from '../src/swings/notify/plan.js';
import { validFcmToken } from '../src/swings/notify/fcm.js';

const PRIVY = 'https://auth.privy.io';
/** A device not used for this long is forgotten, and is new again when it comes back. */
export const FORGET_AFTER_MS = 365 * 86_400_000;
const MAX_PHONES = 10;

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const hash = async (s: string): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).subarray(0, 24));
const bytes = (b64u: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64u.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

type Jwk = JsonWebKey & { kid?: string };
let keys: { app: string; at: number; list: Jwk[] } | null = null;
export const forgetPrivyKeys = (): void => {
  keys = null;
};
async function privyKeys(app: string, fetchImpl: typeof fetch, now: number, need: string | undefined): Promise<Jwk[]> {
  const age = keys?.app === app ? now - keys.at : Infinity;
  // Kept an hour; read again after a minute when a proof names a key that is not among them (Privy changed its keys).
  if (keys && age < 3_600_000 && (age < 60_000 || keys.list.some((k) => k.kid === need))) return keys.list;
  const res = await fetchImpl(`${PRIVY}/api/v1/apps/${encodeURIComponent(app)}/jwks.json`, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`privy keys ${res.status}`);
  keys = { app, at: now, list: ((await res.json()) as { keys?: Jwk[] }).keys ?? [] };
  return keys.list;
}

/** The Privy user an access token proves, or null when it is not a valid, current one for this app. Throws when Privy cannot be reached. */
export async function privyUser(token: unknown, app: string, fetchImpl: typeof fetch, now: number): Promise<string | null> {
  if (typeof token !== 'string' || token.length > 4_000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [h, p, s] = token.split('.') as [string, string, string];
  let head: { alg?: string; kid?: string };
  let claims: { iss?: string; aud?: string | string[]; sub?: string; exp?: number };
  try {
    head = JSON.parse(new TextDecoder().decode(bytes(h))) as typeof head;
    claims = JSON.parse(new TextDecoder().decode(bytes(p))) as typeof claims;
  } catch {
    return null;
  }
  if (head?.alg !== 'ES256' || claims?.iss !== 'privy.io' || ![claims.aud].flat().includes(app)) return null;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now || typeof claims.sub !== 'string' || !claims.sub.startsWith('did:privy:')) return null;
  const jwk = (await privyKeys(app, fetchImpl, now, head.kid)).find((k) => k.kid === head.kid && k.kty === 'EC' && k.crv === 'P-256');
  if (!jwk) return null;
  try {
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(s), new TextEncoder().encode(`${h}.${p}`))) ? claims.sub : null;
  } catch {
    return null;
  }
}

/** "Chrome on Windows", "Aretia app on Android": from the browser's own description, in words of ours only. Pure. */
export function deviceName(ua: string | null | undefined): string {
  const u = ua ?? '';
  const os = /Android/.test(u) ? 'Android' : /iPhone|iPod/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Windows/.test(u) ? 'Windows' : /CrOS/.test(u) ? 'ChromeOS' : /Macintosh|Mac OS X/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : null;
  const app = /; wv\)/.test(u)
    ? 'Aretia app'
    : /Edg(e|A|iOS)?\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SamsungBrowser\//.test(u) ? 'Samsung Internet' : /Firefox\/|FxiOS\//.test(u) ? 'Firefox' : /Chrome\/|CriOS\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : null;
  return app && os ? `${app} on ${os}` : (app ?? (os ? `A browser on ${os}` : 'A device'));
}

/** "Nigeria" from Cloudflare's "NG"; null when it is not known. Pure. */
export function countryName(code: string | null | undefined): string | null {
  if (!code || !/^[A-Z]{2}$/.test(code) || code === 'XX') return null;
  try {
    const n = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
    return n && n !== code ? n : null;
  } catch {
    return null;
  }
}

export function signinMessage(ua: string | null | undefined, country: string | null | undefined): PlannedMessage {
  const where = countryName(country);
  return {
    kind: 'signin',
    title: 'New device signed in',
    // True advice: whoever can read the email can open the wallet, and may have copied its keys.
    body: `${deviceName(ua)}${where ? ` · ${where}` : ''}. If this wasn't you, change your email password now and move your money to a new wallet. Aretia never asks for a code.`,
    url: '/wallet#/settings',
  };
}

export interface SigninInput {
  db: Rest;
  fetchImpl: typeof fetch;
  now: number;
  appId: string | undefined;
  userAgent?: string | null;
  country?: string | null;
  body: Record<string, unknown>;
  /** Sends to one row of notify_channels. */
  send(channel: { id: number; owner: string; kind: 'fcm'; ref: string; secret: null }, m: PlannedMessage): Promise<boolean>;
}

export async function handleSignin(input: SigninInput): Promise<{ status: number; data: Record<string, unknown> }> {
  const { db, body, now } = input;
  if (!input.appId) return { status: 503, data: { error: 'not-configured' } };
  let user: string | null;
  try {
    user = await privyUser(body.access, input.appId, input.fetchImpl, now);
  } catch {
    return { status: 502, data: { error: 'upstream' } };
  }
  if (!user) return { status: 401, data: { error: 'session' } };
  const owner = `account:${await hash(user)}`;
  const mine = `notify_state?owner=eq.${encodeURIComponent(owner)}`;
  const minimal = { prefer: 'return=minimal' };
  const drop = (key: string): Promise<unknown> => db.call(`${mine}&token_key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', headers: minimal });

  // Only a phone that already has alerts on (Firebase has said it is real) is followed.
  const phones = validFcmToken(body.phone) ? ((await db.call(`notify_channels?kind=eq.fcm&ref=eq.${encodeURIComponent(body.phone)}&select=id`)) as { id: number }[]).map((r) => `phone:${r.id}`) : [];
  if (body.op === 'signin-out') {
    for (const k of phones) await drop(k);
    return { status: 200, data: { ok: true } };
  }
  if (typeof body.device !== 'string' || !/^[0-9a-f]{32}$/.test(body.device)) return { status: 400, data: { error: 'bad-request' } };

  await db.call(`${mine}&token_key=like.device:*&updated_at=lt.${now - FORGET_AFTER_MS}`, { method: 'DELETE', headers: minimal });
  const rows = (await db.call(`${mine}&select=token_key&limit=1000`)) as { token_key: string }[];
  const have = new Set(rows.map((r) => r.token_key));
  const device = `device:${await hash(body.device)}`;
  const isNew = !have.has(device);
  let told = 0;

  // A device that was already signed in before this existed is noted without a word: nobody has just signed in on it.
  if (isNew && body.fresh === true) {
    const others = [...have].filter((k) => /^phone:\d+$/.test(k) && !phones.includes(k));
    if (others.length > 0) {
      const chs = (await db.call(`notify_channels?id=in.(${others.map((k) => k.slice(6)).join(',')})&kind=eq.fcm&select=id,owner,kind,ref,secret`)) as { id: number; owner: string; kind: 'fcm'; ref: string; secret: null }[];
      for (const k of others) if (!chs.some((c) => `phone:${c.id}` === k)) await drop(k);
      const m = signinMessage(input.userAgent, input.country);
      for (const c of chs) if (await input.send(c, m)) told++;
      // Reached nobody: the device is not noted, so the page asks again and the alert is not lost.
      if (chs.length > 0 && told === 0) return { status: 503, data: { error: 'not-sent' } };
    }
  }
  const followed = [...have].filter((k) => k.startsWith('phone:')).length;
  const add = [device, ...phones.filter((k) => !have.has(k)).slice(0, Math.max(0, MAX_PHONES - followed))];
  await db.call('notify_state?on_conflict=owner,token_key', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(add.map((k) => ({ owner, token_key: k, baseline: 1, updated_at: now }))) });
  return { status: 200, data: { ok: true, told } };
}
