/**
 * Core of POST /api/card-buy: buying USDC by debit or credit card through Crossmint Onramp, delivered to the person's own wallet as
 * native USDC on Arbitrum (the perps deposit network). Crossmint runs the card payment, KYC and fraud checks; Aretia never holds money.
 *
 * Keys (server environment only): CROSSMINT_SERVER_KEY (sk_production_… or sk_staging_…) and CROSSMINT_CLIENT_KEY (ck_…, public; the
 * browser needs it for Crossmint's payment frame). The key's prefix picks production (www.crossmint.com) or staging. Without both, every
 * action answers 503 and the app hides "Pay by card".
 *
 *   { action: 'config' }                                   whether it is on, and the client key and environment
 *   { action: 'order', email, wallet, amount }             link the wallet to the person (email), create the order; answers orderId,
 *                                                          clientSecret and, when Crossmint asks, the message the wallet must sign
 *   { action: 'prove', email, wallet, signature }          hand Crossmint the wallet's signature over that message
 *   { action: 'status', orderId }                          phase, payment and delivery status only
 *
 * The browser names only the email, its wallet and the dollar amount; the token, network and payment kind are fixed here.
 * Docs: https://docs.crossmint.com/onramp/guides/onramp-to-external-wallets (read 2026-12-04).
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

/** Native USDC on Arbitrum One, as Crossmint names it (production), and Arbitrum Sepolia USDC for staging. */
export const CARD_TOKEN = {
  production: 'arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  staging: 'arbitrum-sepolia:0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
} as const;
export const CARD_CHAIN = { production: 'arbitrum', staging: 'arbitrum-sepolia' } as const;
/** Crossmint's standard limit is $2,000 per person per day; below $10 is not worth the card fee. */
export const CARD_MIN_USD = 10;
export const CARD_MAX_USD = 2000;

const MAX_BODY_BYTES = 2048;
const TIMEOUT_MS = 15_000;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const EMAIL = /^[^\s@"<>]{1,64}@[^\s@"<>]{1,190}\.[a-zA-Z]{2,24}$/;
const ORDER_ID = /^[0-9a-fA-F-]{16,64}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130,}$/;

export interface CardEnv extends ProxyEnv {
  CROSSMINT_SERVER_KEY?: string;
  CROSSMINT_CLIENT_KEY?: string;
}
export interface CardInput {
  method: string;
  origin: string | null;
  ip: string;
  contentType: string | null;
  body: string;
  env: CardEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface CardOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Production or staging, from the key's own prefix. Pure. */
export function cardEnvOf(serverKey: string): 'production' | 'staging' {
  return /_production_/.test(serverKey) ? 'production' : 'staging';
}
export const cardBase = (env: 'production' | 'staging'): string => (env === 'production' ? 'https://www.crossmint.com/api' : 'https://staging.crossmint.com/api');

/** The amount as Crossmint wants it ("25" or "25.5"), or null when outside the limits. Pure. */
export function cardAmount(v: unknown): string | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= CARD_MIN_USD && n <= CARD_MAX_USD ? s : null;
}

const send = (status: number, payload: unknown, headers: Record<string, string>): CardOutput => ({
  status,
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});
const fail = (status: number, error: string, message: string, headers: Record<string, string>): CardOutput => send(status, { error, message }, headers);
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export async function handleCardBuy(input: CardInput): Promise<CardOutput> {
  const { env } = input;
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return fail(405, 'method', 'Use POST.', { ...headers, allow: 'POST, OPTIONS' });
  if (!allowed) return fail(403, 'origin', 'This origin is not allowed.', headers);
  if (!(input.contentType ?? '').toLowerCase().includes('application/json')) return fail(415, 'content-type', 'Send JSON.', headers);
  if (new TextEncoder().encode(input.body).length > MAX_BODY_BYTES) return fail(413, 'too-large', 'Request too large.', headers);
  let p: Record<string, unknown>;
  try {
    p = rec(JSON.parse(input.body)) ?? {};
  } catch {
    return fail(400, 'json', 'Invalid JSON.', headers);
  }

  const serverKey = env.CROSSMINT_SERVER_KEY?.trim();
  const clientKey = env.CROSSMINT_CLIENT_KEY?.trim();
  if (!serverKey || !clientKey) return fail(503, 'not-configured', 'Paying by card is not switched on yet.', headers);
  const mode = cardEnvOf(serverKey);
  if (p.action === 'config') return send(200, { on: true, env: mode, clientKey, min: CARD_MIN_USD, max: CARD_MAX_USD }, headers);
  if (overLimit(`card:${input.ip}`, input.now)) return fail(429, 'rate-limit', 'Too many requests. Try again in a minute.', { ...headers, 'retry-after': '60' });

  const base = cardBase(mode);
  const call = async (path: string, init: RequestInit): Promise<{ status: number; json: Record<string, unknown> | null }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await input.fetchImpl(`${base}${path}`, { ...init, headers: { 'x-api-key': serverKey, 'content-type': 'application/json' }, signal: controller.signal });
      const json = rec(await res.json().catch(() => null));
      return { status: res.status, json };
    } finally {
      clearTimeout(timer);
    }
  };
  const linkPath = (email: string, wallet: string): string => `/2025-06-09/users/${encodeURIComponent(`email:${email}`)}/linked-wallets/${wallet}`;

  try {
    if (p.action === 'order' || p.action === 'prove') {
      const email = typeof p.email === 'string' ? p.email.trim().toLowerCase() : '';
      const wallet = typeof p.wallet === 'string' ? p.wallet.trim() : '';
      if (!EMAIL.test(email)) return fail(400, 'email', 'Enter a valid email address.', headers);
      if (!EVM_ADDRESS.test(wallet)) return fail(400, 'wallet', 'Invalid wallet address.', headers);

      if (p.action === 'prove') {
        if (typeof p.signature !== 'string' || !SIGNATURE.test(p.signature)) return fail(400, 'signature', 'Invalid signature.', headers);
        const r = await call(linkPath(email, wallet), { method: 'PUT', body: JSON.stringify({ chain: CARD_CHAIN[mode], proof: p.signature }) });
        const verified = rec(r.json?.ownership)?.verified === true;
        if (r.status >= 400 || !verified) return fail(422, 'not-verified', 'Crossmint could not confirm this wallet is yours. Try again.', headers);
        return send(200, { verified: true }, headers);
      }

      const amount = cardAmount(p.amount);
      if (!amount) return fail(400, 'amount', `Enter between $${CARD_MIN_USD} and $${CARD_MAX_USD.toLocaleString('en-US')}.`, headers);
      // The wallet belongs to the person (Crossmint creates the user on first use); ownership is proved by signature when Crossmint asks.
      const link = await call(linkPath(email, wallet), { method: 'PUT', body: JSON.stringify({ chain: CARD_CHAIN[mode] }) });
      if (link.status >= 500) return fail(502, 'upstream', 'Crossmint could not be reached. Try again shortly.', headers);
      const r = await call('/2022-06-09/orders', {
        method: 'POST',
        body: JSON.stringify({
          recipient: { walletAddress: wallet },
          payment: { method: 'card', receiptEmail: email },
          lineItems: [{ tokenLocator: CARD_TOKEN[mode], executionParameters: { mode: 'exact-in', amount } }],
        }),
      });
      const order = rec(r.json?.order);
      const clientSecret = r.json?.clientSecret;
      if (r.status >= 400 || !order || typeof order.orderId !== 'string' || typeof clientSecret !== 'string') {
        return fail(r.status === 429 ? 429 : 422, 'order', 'Crossmint could not start this purchase. Check the amount and try again.', headers);
      }
      const payment = rec(order.payment);
      const message = payment?.status === 'requires-recipient-verification' ? rec(payment.preparation)?.message : null;
      return send(200, { orderId: order.orderId, clientSecret, verify: typeof message === 'string' ? message : null, phase: order.phase ?? null }, headers);
    }

    if (p.action === 'status') {
      if (typeof p.orderId !== 'string' || !ORDER_ID.test(p.orderId)) return fail(400, 'order', 'Invalid order.', headers);
      const r = await call(`/2022-06-09/orders/${p.orderId}`, { method: 'GET' });
      if (r.status === 404) return fail(404, 'order', 'Order not found.', headers);
      if (r.status >= 400 || !r.json) return fail(502, 'upstream', 'Crossmint could not be reached.', headers);
      const item = rec((Array.isArray(r.json.lineItems) ? r.json.lineItems : [])[0]);
      const delivery = rec(item?.delivery);
      const payment = rec(r.json.payment);
      return send(
        200,
        {
          phase: typeof r.json.phase === 'string' ? r.json.phase : null,
          payment: typeof payment?.status === 'string' ? payment.status : null,
          delivery: typeof delivery?.status === 'string' ? delivery.status : null,
          txId: typeof delivery?.txId === 'string' ? delivery.txId : null,
        },
        headers,
      );
    }
    return fail(400, 'action', 'Unknown action.', headers);
  } catch {
    return fail(504, 'timeout', 'Crossmint did not answer in time.', headers);
  }
}
