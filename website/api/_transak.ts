/**
 * Buy and sell crypto with cash through Transak. Transak takes the payment and checks identity on its own page; Aretia never
 * sees a card, a bank account or a document and never holds funds: the crypto goes to the person's own connected wallet.
 *
 *   POST /api/swings-transak { op: 'config' }                                    whether Transak is set up on this server
 *   POST /api/swings-transak { op: 'url', mode: 'buy' | 'sell', solana?, evm? }  a one-time widget link for this person
 *
 * Transak requires the widget link to be made on the partner's server (Create Widget URL API): the wallet addresses go into
 * the session here, locked so they cannot be edited on Transak's page, and the link is single-use and expires in 5 minutes.
 * Needs TRANSAK_API_KEY and TRANSAK_API_SECRET; TRANSAK_ENV=staging uses Transak's test environment (no real money).
 * The partner access token (valid 7 days) is kept in memory and refreshed when it ends or is refused.
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export interface TransakEnv extends ProxyEnv {
  TRANSAK_API_KEY?: string;
  TRANSAK_API_SECRET?: string;
  TRANSAK_ENV?: string;
}
export interface TransakInput {
  method: string;
  origin: string | null;
  ip: string;
  body: unknown;
  env: TransakEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface TransakOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

const HOSTS = {
  production: { partner: 'https://api.transak.com', gateway: 'https://api-gateway.transak.com', widget: 'https://global.transak.com' },
  staging: { partner: 'https://api-stg.transak.com', gateway: 'https://api-gateway-stg.transak.com', widget: 'https://global-stg.transak.com' },
} as const;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Transak's network names for the networks Aretia supports (Robinhood Chain is not offered). */
export const TRANSAK_EVM_NETWORKS = ['ethereum', 'bsc', 'polygon', 'base'] as const;
const REFERRER = 'aretiafinance.org';
const RETURN_URL = 'https://aretiafinance.org/wallet#/send';

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const json = (status: number, data: unknown, headers: Record<string, string>): TransakOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });

/** The scheme and host of a link, or null when it is not a link. */
const originOf = (u: string): string | null => {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
};

let token: { value: string; expiresAt: number } | null = null;
export function resetTransakState(): void {
  token = null;
}

function setup(env: TransakEnv): { key: string; secret: string; hosts: (typeof HOSTS)[keyof typeof HOSTS] } | null {
  const key = env.TRANSAK_API_KEY?.trim();
  const secret = env.TRANSAK_API_SECRET?.trim();
  if (!key || !secret) return null;
  return { key, secret, hosts: env.TRANSAK_ENV?.trim() === 'staging' ? HOSTS.staging : HOSTS.production };
}

/** The wallets for the session, by Transak network name; null when no usable wallet was given. */
export function walletAddressesData(solana: unknown, evm: unknown): { networks: Record<string, { address: string }> } | null {
  const networks: Record<string, { address: string }> = {};
  if (typeof solana === 'string' && SOLANA_ADDRESS.test(solana.trim())) networks.solana = { address: solana.trim() };
  if (typeof evm === 'string' && EVM_ADDRESS.test(evm.trim())) for (const n of TRANSAK_EVM_NETWORKS) networks[n] = { address: evm.trim() };
  return Object.keys(networks).length > 0 ? { networks } : null;
}

async function accessToken(s: NonNullable<ReturnType<typeof setup>>, f: typeof fetch, now: number, fresh = false): Promise<string> {
  if (!fresh && token && token.expiresAt - 60_000 > now) return token.value;
  const res = await f(`${s.hosts.partner}/partners/api/v2/refresh-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'api-secret': s.secret, 'x-api-key': s.key },
    body: JSON.stringify({ apiKey: s.key }),
  });
  const out = obj(obj(await res.json().catch(() => null)).data);
  if (!res.ok || typeof out.accessToken !== 'string') throw new Error(`token ${res.status}`);
  const expiresAt = typeof out.expiresAt === 'number' ? out.expiresAt * 1000 : now + 6 * 86_400_000;
  token = { value: out.accessToken, expiresAt };
  return token.value;
}

async function createSession(s: NonNullable<ReturnType<typeof setup>>, f: typeof fetch, now: number, userIp: string, widgetParams: Record<string, unknown>): Promise<string> {
  for (const fresh of [false, true]) {
    const access = await accessToken(s, f, now, fresh);
    const res = await f(`${s.hosts.gateway}/api/v2/auth/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'access-token': access, 'x-api-key': s.key, 'x-user-ip': userIp },
      body: JSON.stringify({ widgetParams }),
    });
    // A token refused (another server instance refreshed it, or it ended) is refreshed once and the request tried again.
    if ((res.status === 401 || res.status === 403) && !fresh) continue;
    const url = obj(obj(await res.json().catch(() => null)).data).widgetUrl;
    if (!res.ok || typeof url !== 'string' || originOf(url) !== s.hosts.widget) throw new Error(`session ${res.status}`);
    return url;
  }
  throw new Error('session refused');
}

export async function handleTransak(input: TransakInput): Promise<TransakOutput> {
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
  if (overLimit(`transak:${input.ip}`, input.now, 30)) return json(429, { error: 'rate-limit', message: 'Too many requests. Try again in a minute.' }, { ...headers, 'retry-after': '60' });
  const body = obj(input.body);
  const s = setup(input.env);
  if (body.op === 'config') return json(200, { enabled: s !== null }, headers);
  if (body.op !== 'url') return json(400, { error: 'bad-request' }, headers);
  if (!s) return json(503, { error: 'not-configured', message: 'Buying and selling with cash is not switched on yet.' }, headers);
  const wallets = walletAddressesData(body.solana, body.evm);
  if (!wallets) return json(400, { error: 'no-wallet', message: 'Connect a wallet first, so the crypto goes to your own wallet.' }, headers);
  const widgetParams: Record<string, unknown> = {
    apiKey: s.key,
    referrerDomain: REFERRER,
    productsAvailed: body.mode === 'sell' ? 'SELL' : 'BUY',
    walletAddressesData: wallets,
    disableWalletAddressForm: true,
    redirectURL: RETURN_URL,
  };
  try {
    return json(200, { url: await createSession(s, input.fetchImpl, input.now, input.ip, widgetParams) }, headers);
  } catch {
    return json(502, { error: 'provider', message: 'Transak could not be reached right now. Try again in a minute.' }, headers);
  }
}
