/**
 * Phone notifications for the Android (and later iPhone) app, through Firebase Cloud Messaging, without a library.
 *
 * The server proves who it is with the Firebase service account (FCM_SERVICE_ACCOUNT, the JSON key kept in Cloudflare): it signs a short
 * token (RS256), swaps it at Google for an access token (kept for most of its hour), and posts the message to the phone's
 * registration token. A message carries only a title, a line and a link back to the site, as every other alert does.
 */
import { b64uEncode } from './vapid.js';
import { notificationImage } from './plan.js';

export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** The parts of the Firebase key the server needs, or null when the setting is missing or not a service account. */
export function parseServiceAccount(raw: string | undefined | null): ServiceAccount | null {
  if (!raw?.trim()) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof v.project_id === 'string' ? v.project_id : '';
    const clientEmail = typeof v.client_email === 'string' ? v.client_email : '';
    const privateKey = typeof v.private_key === 'string' ? v.private_key : '';
    if (!/^[a-z0-9-]{4,40}$/.test(projectId) || !clientEmail.includes('@') || !privateKey.includes('PRIVATE KEY')) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

/** A phone's registration token as Firebase hands it out: long, plain characters only. */
export function validFcmToken(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_:-]{100,600}$/.test(v);
}

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function pemBody(pem: string): Uint8Array<ArrayBuffer> {
  const b64 = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The signed request for an access token (a JWT, RS256), valid for an hour from `now`. */
export async function signedAssertion(sa: ServiceAccount, now: number): Promise<string> {
  const iat = Math.floor(now / 1000);
  const head = b64uEncode(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ iss: sa.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })));
  const key = await crypto.subtle.importKey('pkcs8', pemBody(sa.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${head}.${claims}`)));
  return `${head}.${claims}.${b64uEncode(sig)}`;
}

let cached: { email: string; token: string; until: number } | null = null;

/** An access token for sending, reused until five minutes before it runs out. */
export async function accessToken(sa: ServiceAccount, fetchImpl: typeof fetch, now: number, why?: (reason: string) => void): Promise<string | null> {
  if (cached && cached.email === sa.clientEmail && cached.until > now) return cached.token;
  const assertion = await signedAssertion(sa, now);
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion}`,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: unknown } | null;
    why?.(`google-sign-in ${res.status} ${reasonCode(err?.error)}`.trim());
    return null;
  }
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!body?.access_token) return null;
  cached = { email: sa.clientEmail, token: body.access_token, until: now + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000 };
  return body.access_token;
}

/** Only a short code such as SENDER_ID_MISMATCH or invalid_grant is ever passed on, never text an outside service wrote. Pure. */
export const reasonCode = (v: unknown): string => (typeof v === 'string' && /^[A-Za-z_]{3,40}$/.test(v) ? v : '');

/** Test seam: forget the access token. */
export function forgetAccessToken(): void {
  cached = null;
}

export interface PhoneMessage {
  title: string;
  body: string;
  /** A path on this site; the app opens it when the notification is tapped. */
  url: string;
  /** The token's picture (https), shown large on the right of the notification, as other trading apps do. */
  image?: string | null;
  /** A liquidation warning: worth nothing once it is old, so a phone that was offline does not get it late; and the open app, which warns by itself, leaves it out. */
  urgent?: boolean;
}

/**
 * Sends one notification. Returns the HTTP status, with 404 also meaning "this phone is no longer registered" (Firebase answers
 * UNREGISTERED or an invalid token that way), so the caller can forget it.
 */
export async function sendFcm(fetchImpl: typeof fetch, sa: ServiceAccount, deviceToken: string, m: PhoneMessage, now: number, why?: (reason: string) => void, checkOnly = false): Promise<number> {
  const token = await accessToken(sa, fetchImpl, now, why);
  if (!token) return 401;
  const image = notificationImage(m.image);
  const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${sa.projectId}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      // Firebase checks the message and the phone's token, and sends nothing.
      ...(checkOnly ? { validate_only: true } : {}),
      message: {
        token: deviceToken,
        notification: { title: m.title.slice(0, 120), body: m.body.slice(0, 240), ...(image ? { image } : {}) },
        data: { url: m.url, ...(m.urgent ? { kind: 'liquidation' } : {}), ...(image ? { image } : {}) },
        // 'alerts' is the channel the app creates when phone alerts are turned on (walletAppPush.ts). The small icon is the
        // white Aretia mark (ic_stat_aretia) tinted blue; the token's picture shows on the right.
        android: { priority: 'HIGH', ...(m.urgent ? { ttl: '600s' } : {}), notification: { channel_id: 'alerts', icon: 'ic_stat_aretia', default_sound: true, color: '#2563eb', ...(image ? { image } : {}) } },
        apns: { payload: { aps: { sound: 'default', ...(image ? { 'mutable-content': 1 } : {}) } }, ...(image ? { fcm_options: { image } } : {}) },
      },
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: { status?: string; details?: { errorCode?: string }[]; message?: string } } | null;
    const code = err?.error?.details?.find((d) => d.errorCode)?.errorCode ?? '';
    why?.(`firebase ${res.status} ${reasonCode(code) || reasonCode(err?.error?.status)}`.trim());
    if (res.status === 400 && code === 'INVALID_ARGUMENT' && /registration token/i.test(err?.error?.message ?? '')) return 404;
  }
  if (res.status === 404) return 404;
  return res.status;
}
