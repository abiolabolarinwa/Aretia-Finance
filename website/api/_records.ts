/**
 * POST /api/record: write-only user records (d1-aretia/0003_user_records.sql). There is deliberately no read operation: the data
 * (email + wallet + activity + country/city) is private to the server and read only by an admin in Cloudflare.
 *
 *   { op: 'seen', address, network, email? }   a wallet in use; country/city come from Cloudflare, never from the page
 *   { op: 'activity', address, network, chain, kind, tx, tokenIn?, tokenOut?, amountIn?, amountOut? }
 *
 * An email is stored only when Privy says that email's embedded wallet is this very address, so nobody can attach an email to
 * someone else's wallet. Values are cut to short plain text. Rate limited per IP.
 */
import { isOriginAllowed, type ProxyEnv } from './_rpcProxy.js';
import { overBudget } from './_limits.js';
import type { D1Like } from './_d1Rest.js';
import { cleanEmail, walletsOf } from './_emailWallet.js';
import { checkActivity } from './_recordVerify.js';

export interface RecordEnv extends ProxyEnv {
  PRIVY_APP_ID?: string;
  PRIVY_APP_SECRET?: string;
}
export interface Place {
  country?: string | null;
  region?: string | null;
  city?: string | null;
}
export interface RecordInput {
  method: string;
  origin: string | null;
  ip: string;
  body: unknown;
  db: D1Like;
  env: RecordEnv;
  place: Place;
  fetchImpl: typeof fetch;
  now: number;
  /** The on-chain check; tests replace it. */
  verify?: typeof checkActivity;
}

const out = (status: number) => ({ status, body: status === 204 ? '' : JSON.stringify({ ok: status < 300 }), headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Short plain text: letters, numbers and a few separators only. */
export function plain(v: unknown, max = 100): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(/[^A-Za-z0-9 .:_@+\-/]/g, '').trim().slice(0, max);
  return s || null;
}
const ADDRESS = /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
const TX = /^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{32,90}|hl-[0-9]{1,20})$/;

async function emailOwns(email: string, address: string, network: 'evm' | 'solana', env: RecordEnv, fetchImpl: typeof fetch): Promise<boolean> {
  if (!env.PRIVY_APP_ID || !env.PRIVY_APP_SECRET) return false;
  try {
    const res = await fetchImpl('https://auth.privy.io/api/v1/users/email/address', {
      method: 'POST',
      headers: { authorization: `Basic ${btoa(`${env.PRIVY_APP_ID}:${env.PRIVY_APP_SECRET}`)}`, 'privy-app-id': env.PRIVY_APP_ID, 'content-type': 'application/json' },
      body: JSON.stringify({ address: email }),
    });
    if (!res.ok) return false;
    const w = walletsOf(await res.json());
    const mine = network === 'evm' ? w.evm : w.solana;
    return Boolean(mine) && (network === 'evm' ? mine!.toLowerCase() === address.toLowerCase() : mine === address);
  } catch {
    return false;
  }
}

export async function handleRecord(input: RecordInput) {
  if (input.method !== 'POST') return out(405);
  if (!isOriginAllowed(input.origin, input.env)) return out(403);
  if (overBudget(`record:${input.ip}`, input.now, 60)) return out(429);
  const b = (typeof input.body === 'object' && input.body !== null ? input.body : {}) as Record<string, unknown>;
  const network = b.network === 'evm' || b.network === 'solana' ? b.network : null;
  const address = typeof b.address === 'string' && ADDRESS.test(b.address) ? (network === 'evm' ? b.address.toLowerCase() : b.address) : null;
  if (!network || !address || (network === 'evm') !== address.startsWith('0x')) return out(400);
  const country = plain(input.place.country, 8);
  const region = plain(input.place.region, 60);
  const city = plain(input.place.city, 60);

  if (b.op === 'seen') {
    const email = cleanEmail(b.email);
    const verified = email && (await emailOwns(email, address, network, input.env, input.fetchImpl)) ? email : null;
    await input.db
      .prepare(
        `insert into user_wallets (address, network, email, country, region, city, first_seen, last_seen) values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (address, network) do update set email = coalesce(excluded.email, user_wallets.email), country = coalesce(excluded.country, user_wallets.country),
         region = coalesce(excluded.region, user_wallets.region), city = coalesce(excluded.city, user_wallets.city), last_seen = excluded.last_seen`,
      )
      .bind(address, network, verified, country, region, city, input.now, input.now)
      .run();
    return out(204);
  }
  if (b.op === 'activity') {
    const tx = typeof b.tx === 'string' && TX.test(b.tx) ? b.tx : null;
    const kind = plain(b.kind, 20);
    const chain = plain(b.chain, 30);
    if (!tx || !kind || !chain) return out(400);
    // Saved only when the chain shows this address made it and it succeeded (api/_recordVerify.ts). 202: not on chain yet, ask again.
    const seen = await (input.verify ?? checkActivity)(input.fetchImpl, { chain, tx, address, network });
    if (seen === 'pending') return out(202);
    if (seen === 'no') return out(422);
    await input.db
      .prepare(
        `insert into user_activity (id, address, network, chain, kind, tx, token_in, token_out, amount_in, amount_out, country, city, at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
      )
      .bind(`${chain}:${tx}`, address, network, chain, kind, tx, plain(b.tokenIn, 64), plain(b.tokenOut, 64), plain(b.amountIn, 40), plain(b.amountOut, 40), country, city, input.now)
      .run();
    return out(204);
  }
  return out(400);
}
