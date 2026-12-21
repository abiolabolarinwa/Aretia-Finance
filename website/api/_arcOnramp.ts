/**
 * Core of POST /api/arc-onramp: buying USDC by debit card, Apple Pay or Google Pay through Circle's Arc Onramp Kit. Circle's window takes
 * the payment and does the identity check, then sends USDC on Arc to the person's own wallet. Aretia never sees a card or holds money.
 *
 * Settings (server environment only):
 *   CIRCLE_API_KEY    TEST_API_KEY:… runs Circle's sandbox (no real money, testnet USDC); LIVE_API_KEY:… is real payments.
 *   ARC_ONRAMP_LIVE   must be 1 as well before a live key does anything, so putting the live key in cannot start real sales by itself.
 * Anything else answers 503 and the app shows nothing. In the sandbox the app shows the option only in a browser that asked for the test
 * (walletArcOnramp.ts), so customers never meet a purchase that delivers test money.
 *
 *   { action: 'config' }              whether it is on, and whether it is the sandbox
 *   { action: 'session', wallet }     a 30-minute session for Circle's window, for that wallet, USDC on Arc only
 * Docs: https://docs.arc.io/app-kit/onramp (read 2026-12-21).
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

const MAX_BODY_BYTES = 1024;
const TIMEOUT_MS = 15_000;
/** New sessions one caller may ask for in a minute. */
export const SESSIONS_PER_MINUTE = 6;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = /^0x0{40}$/;

export const ARC_ONRAMP_URLS = {
  sandbox: { api: 'https://api-test.circle.com', widget: 'https://onramp-sandbox.arc.io' },
  live: { api: 'https://api.circle.com', widget: 'https://onramp.arc.io' },
} as const;
export type ArcOnrampMode = keyof typeof ARC_ONRAMP_URLS;

export interface ArcOnrampEnv extends ProxyEnv {
  CIRCLE_API_KEY?: string;
  ARC_ONRAMP_LIVE?: string;
}
export interface ArcOnrampInput {
  method: string;
  origin: string | null;
  ip: string;
  contentType: string | null;
  body: string;
  env: ArcOnrampEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface ArcOnrampOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Sandbox, live, or off, from the key's own prefix and the live switch. Pure. */
export function arcOnrampMode(env: Pick<ArcOnrampEnv, 'CIRCLE_API_KEY' | 'ARC_ONRAMP_LIVE'>): ArcOnrampMode | null {
  const key = env.CIRCLE_API_KEY?.trim() ?? '';
  if (/^TEST_API_KEY:[^:\s]+:[^:\s]+$/.test(key)) return 'sandbox';
  if (/^LIVE_API_KEY:[^:\s]+:[^:\s]+$/.test(key) && env.ARC_ONRAMP_LIVE?.trim() === '1') return 'live';
  return null;
}

/** The page's host name for Circle's frame check; none for a local page, which the sandbox accepts by itself. Pure. */
export function referrerHost(origin: string): string | undefined {
  const host = new URL(origin).hostname;
  return host === 'localhost' || host === '127.0.0.1' ? undefined : host;
}

/** A steady name for the person at Circle, made from the wallet, so nothing else about them is sent. */
async function userIdOf(wallet: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`aretia-onramp:${wallet.toLowerCase()}`));
  return [...new Uint8Array(d)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleArcOnramp(input: ArcOnrampInput): Promise<ArcOnrampOutput> {
  const { env } = input;
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store', 'content-type': 'application/json' };
  const send = (status: number, payload: unknown, more: Record<string, string> = {}): ArcOnrampOutput => ({ status, headers: { ...headers, ...more }, body: JSON.stringify(payload) });
  const fail = (status: number, error: string, message: string, more: Record<string, string> = {}): ArcOnrampOutput => send(status, { error, message }, more);

  const allowed = isOriginAllowed(input.origin, env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return fail(405, 'method', 'Use POST.', { allow: 'POST, OPTIONS' });
  if (!allowed) return fail(403, 'origin', 'This origin is not allowed.');
  if (!(input.contentType ?? '').toLowerCase().includes('application/json')) return fail(415, 'content-type', 'Send JSON.');
  if (new TextEncoder().encode(input.body).length > MAX_BODY_BYTES) return fail(413, 'too-large', 'Request too large.');
  let p: { action?: unknown; wallet?: unknown };
  try {
    p = (JSON.parse(input.body) as typeof p | null) ?? {};
  } catch {
    return fail(400, 'json', 'Invalid JSON.');
  }

  const mode = arcOnrampMode(env);
  if (!mode) return fail(503, 'not-configured', 'Buying with a card is not switched on yet.');
  if (p.action === 'config') return send(200, { on: true, mode });
  if (p.action !== 'session') return fail(400, 'action', 'Unknown action.');
  const wallet = typeof p.wallet === 'string' ? p.wallet.trim() : '';
  if (!EVM_ADDRESS.test(wallet) || ZERO.test(wallet)) return fail(400, 'wallet', 'Invalid wallet address.');
  if (overLimit(`arc-onramp:${input.ip}`, input.now, SESSIONS_PER_MINUTE)) return fail(429, 'rate-limit', 'Too many tries. Wait a minute, then try again.', { 'retry-after': '60' });

  try {
    const { createOnrampServerKit } = await import('@circle-fin/onramp-kit/server');
    const urls = ARC_ONRAMP_URLS[mode];
    const kit = createOnrampServerKit({
      apiKey: env.CIRCLE_API_KEY!.trim(),
      baseUrl: urls.api,
      widgetBaseUrl: urls.widget,
      referrerDomain: referrerHost(input.origin!),
      requestTimeoutMs: TIMEOUT_MS,
      fetch: input.fetchImpl,
    });
    const session = await kit.createSession({ appUserId: await userIdOf(wallet), destinationAddress: wallet, assets: { tokens: ['USDC'], chains: ['arc'] } });
    return send(200, { mode, session });
  } catch (e) {
    // The kit's errors carry a kind and a name, never the key; only those are written to the log.
    const { type, name } = (e ?? {}) as { type?: string; name?: string };
    console.error('arc-onramp: no session', type ?? 'unknown', name ?? '');
    if (type === 'RATE_LIMIT') return fail(429, 'rate-limit', 'Circle is busy. Wait a minute, then try again.', { 'retry-after': '60' });
    if (type === 'NETWORK') return fail(504, 'timeout', 'Circle did not answer in time. Try again.');
    return fail(502, 'upstream', 'Circle could not start this purchase. Nothing was charged.');
  }
}
