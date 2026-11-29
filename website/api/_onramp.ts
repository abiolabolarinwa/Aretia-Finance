/**
 * Buy and sell crypto with cash through Onramper, an aggregator that picks a provider (MoonPay, Transak, Mercuryo, local
 * bank-transfer ramps and others) for each person's country and payment method. Aretia never sees a card, a bank account
 * or an identity document, and never holds funds: the crypto goes straight to the person's own wallet.
 *
 *   POST /api/swings-onramp { op: 'config' }                                   whether Onramper is set up on this server
 *   POST /api/swings-onramp { op: 'url', mode: 'buy' | 'sell', solana?, evm? } a signed widget link with the person's wallets
 *
 * The wallet addresses are put in the link and signed here (Onramper "Sign a URL (V2)", Ed25519), so a link cannot be
 * changed to send someone's purchase to another address. Needs ONRAMPER_API_KEY (pk_prod_...) and ONRAMPER_SIGNING_KEY
 * (the Ed25519 private key in PEM form; "\n" written as two characters is accepted) in the server's environment.
 */
import { createHash, createPrivateKey, randomUUID, sign } from 'node:crypto';
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export interface OnrampEnv extends ProxyEnv {
  ONRAMPER_API_KEY?: string;
  ONRAMPER_SIGNING_KEY?: string;
  /** Where the widget lives; only for tests. */
  ONRAMPER_WIDGET_URL?: string;
}
export interface OnrampInput {
  method: string;
  origin: string | null;
  ip: string;
  body: unknown;
  env: OnrampEnv;
  now: number;
}
export interface OnrampOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

const WIDGET = 'https://buy.onramper.com/';
const EXPIRY_MS = 15 * 60_000;
const EMPTY_BODY_SHA256 = createHash('sha256').update('').digest('hex');
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Onramper's network ids for the networks Aretia supports. Robinhood Chain is not offered by Onramper. To confirm against the live /supported list once the key is set. */
export const ONRAMPER_EVM_NETWORKS = ['ethereum', 'bsc', 'polygon', 'base'] as const;

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const json = (status: number, data: unknown, headers: Record<string, string>): OnrampOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });

function keys(env: OnrampEnv): { apiKey: string; pem: string } | null {
  const apiKey = env.ONRAMPER_API_KEY?.trim();
  const pem = env.ONRAMPER_SIGNING_KEY?.trim().replace(/\\n/g, '\n');
  return apiKey && pem ? { apiKey, pem } : null;
}

/** The wallets for the link: one per network the person has connected, lower-case network ids. */
export function networkWallets(solana: unknown, evm: unknown): string | null {
  const parts: string[] = [];
  if (typeof solana === 'string' && SOLANA_ADDRESS.test(solana.trim())) parts.push(`solana:${solana.trim()}`);
  if (typeof evm === 'string' && EVM_ADDRESS.test(evm.trim())) for (const n of ONRAMPER_EVM_NETWORKS) parts.push(`${n}:${evm.trim()}`);
  return parts.length > 0 ? parts.join(',') : null;
}

/**
 * Signs the widget link (Onramper Signature V2): every parameter set here is listed in sigV2Fields and signed, because a
 * parameter that is not listed is stripped by Onramper.
 */
export function signedWidgetUrl(fields: Record<string, string>, pem: string, now: number, widget = WIDGET, nonce: string = randomUUID()): string {
  const timestamp = new Date(now).toISOString();
  const query = new URLSearchParams(fields);
  query.sort();
  const content = ['ONRAMPER-SIG-V2', timestamp, nonce, 'GET', '/', query.toString(), '', EMPTY_BODY_SHA256].join('\n');
  const signature = sign(null, Buffer.from(content), createPrivateKey(pem)).toString('base64');
  const url = new URL(widget);
  for (const [k, v] of query) url.searchParams.set(k, v);
  url.searchParams.set('sigV2', `v2:${signature}`);
  url.searchParams.set('sigV2Timestamp', timestamp);
  url.searchParams.set('sigV2Nonce', nonce);
  url.searchParams.set('sigV2Expiry', new Date(now + EXPIRY_MS).toISOString());
  url.searchParams.set('sigV2Fields', [...query.keys()].sort().join(','));
  return url.toString();
}

export async function handleOnramp(input: OnrampInput): Promise<OnrampOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return json(405, { error: 'method' }, { ...headers, allow: 'POST, OPTIONS' });
  if (!allowed) return json(403, { error: 'origin' }, headers);
  if (overLimit(`onramp:${input.ip}`, input.now, 30)) return json(429, { error: 'rate-limit', message: 'Too many requests. Try again in a minute.' }, { ...headers, 'retry-after': '60' });
  const body = obj(input.body);
  const k = keys(input.env);
  if (body.op === 'config') return json(200, { enabled: k !== null }, headers);
  if (body.op !== 'url') return json(400, { error: 'bad-request' }, headers);
  if (!k) return json(503, { error: 'not-configured', message: 'Buying and selling with cash is not switched on yet.' }, headers);
  const mode = body.mode === 'sell' ? 'sell' : 'buy';
  const wallets = networkWallets(body.solana, body.evm);
  if (!wallets) return json(400, { error: 'no-wallet', message: 'Connect a wallet first, so the crypto goes to your own wallet.' }, headers);
  const fields: Record<string, string> = { apiKey: k.apiKey, mode, networkWallets: wallets, successRedirectUrl: 'https://aretiafinance.org/wallet#/send' };
  try {
    return json(200, { url: signedWidgetUrl(fields, k.pem, input.now, input.env.ONRAMPER_WIDGET_URL ?? WIDGET) }, headers);
  } catch {
    return json(500, { error: 'signing', message: 'The link could not be prepared. Try again later.' }, headers);
  }
}
