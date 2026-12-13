/**
 * POST /api/email-wallet: the Aretia wallet that belongs to an email address, so someone can be paid by email even before they have
 * signed up (owner decision 2026-12-09: @username is the main way to pay, email is the extra for people not on Aretia yet).
 *
 *   { op: 'resolve', email }   -> { evm, solana }   the email's Aretia (Privy) wallets; made in advance when the email has none yet
 *
 * How it works: Aretia's email sign-in is Privy. Privy can create a person's wallets for an email before they ever sign in
 * ("pregenerated wallets"); when they later sign in with that email they find the same wallets, with whatever was sent to them.
 * Every email gets an answer (a wallet is made when there is none), so this never tells anyone whether an email is on Aretia.
 *
 * Guard rails: only a signed-in Aretia profile may ask (api/_profiles.ts session), a few lookups per profile per hour, and nothing
 * about the email is stored by Aretia. The addresses returned are what the sender's own wallet then pays, after its normal review.
 * Needs PRIVY_APP_ID and PRIVY_APP_SECRET (server secret, never in the page); without them it answers 503.
 */
import { isOriginAllowed, type ProxyEnv } from './_rpcProxy.js';
import { overBudget } from './_limits.js';
import type { D1Like } from './_d1Rest.js';
import { profileSession } from './_profiles.js';

export interface EmailWalletEnv extends ProxyEnv {
  SWINGS_SESSION_SECRET?: string;
  PRIVY_APP_ID?: string;
  PRIVY_APP_SECRET?: string;
  APP_ENV?: string;
}
export interface EmailWalletInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip?: string;
  body: unknown;
  db: D1Like;
  env: EmailWalletEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface EmailWalletOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Lookups one profile may make per hour (each may create a Privy user, so this is kept low). */
export const RESOLVES_PER_HOUR = 20;
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const json = (status: number, data: unknown): EmailWalletOutput => ({ status, body: JSON.stringify(data), headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** The email as Privy matches it: trimmed and lower case. Null when it is not an email address. */
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

interface LinkedAccount {
  type?: string;
  address?: string;
  chain_type?: string;
  wallet_client?: string;
  wallet_client_type?: string;
  connector_type?: string;
}
/** The Privy embedded wallets in a Privy user object. */
export function walletsOf(user: unknown): { evm: string | null; solana: string | null } {
  const accounts = ((user as { linked_accounts?: LinkedAccount[] } | null)?.linked_accounts ?? []).filter(
    (a) => a?.type === 'wallet' && typeof a.address === 'string' && (a.wallet_client === 'privy' || a.wallet_client_type === 'privy' || a.connector_type === 'embedded'),
  );
  const pick = (chain: string): string | null => accounts.find((a) => a.chain_type === chain)?.address ?? null;
  return { evm: pick('ethereum'), solana: pick('solana') };
}

export async function handleEmailWallet(input: EmailWalletInput): Promise<EmailWalletOutput> {
  if (input.method !== 'POST') return json(405, { error: 'method' });
  if (!isOriginAllowed(input.origin, input.env)) return json(403, { error: 'origin' });
  const { PRIVY_APP_ID: appId, PRIVY_APP_SECRET: secret, SWINGS_SESSION_SECRET: sessionKey } = input.env;
  if (!appId || !secret || !sessionKey) return json(503, { error: 'not-configured', message: 'Sending to an email is not set up yet.' });
  const body = (typeof input.body === 'object' && input.body !== null ? input.body : {}) as { op?: unknown; email?: unknown };
  if (body.op !== 'resolve') return json(400, { error: 'bad-request' });
  const email = cleanEmail(body.email);
  if (!email) return json(400, { error: 'bad-email', message: 'That is not an email address.' });
  const who = await profileSession(sessionKey, input.authorization, input.now, input.db);
  if (!who) return json(401, { error: 'signed-out', message: 'Sign in to send to an email.' });
  // Profiles are free to make, so an IP limit too: each lookup may create a Privy user.
  if (overBudget(`emailwallet-ip:${input.ip}`, input.now, RESOLVES_PER_HOUR, 3_600_000)) return json(429, { error: 'rate-limit', message: 'Too many email lookups. Try again in an hour.' });
  if (overBudget(`emailwallet:${who.profileId}`, input.now, RESOLVES_PER_HOUR, 3_600_000)) return json(429, { error: 'rate-limit', message: 'Too many email lookups. Try again in an hour.' });

  const headers = { authorization: `Basic ${btoa(`${appId}:${secret}`)}`, 'privy-app-id': appId, 'content-type': 'application/json' };
  try {
    let res = await input.fetchImpl('https://auth.privy.io/api/v1/users/email/address', { method: 'POST', headers, body: JSON.stringify({ address: email }) });
    let user: unknown = null;
    if (res.ok) user = await res.json();
    else if (res.status !== 404) throw new Error(`privy ${res.status}`);
    let w = walletsOf(user);
    if (!user) {
      // Not on Aretia yet: make their wallets now, so the money waits for them under this email.
      res = await input.fetchImpl('https://auth.privy.io/api/v1/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({ linked_accounts: [{ type: 'email', address: email }], wallets: [{ chain_type: 'ethereum' }, { chain_type: 'solana' }] }),
      });
      if (!res.ok) throw new Error(`privy ${res.status}`);
      w = walletsOf(await res.json());
    } else if (!w.evm || !w.solana) {
      // Signed up but missing a wallet on one family: add it, so both kinds of payment can reach them.
      // Privy's "embedded wallet for an existing user" call, which links the wallet to the person's email sign-in and answers with the
      // user. (POST /v1/wallets with an owner made a separate server wallet that walletsOf never sees, so every lookup made another.)
      const id = (user as { id?: string }).id;
      const missing = [!w.evm ? 'ethereum' : null, !w.solana ? 'solana' : null].filter(Boolean) as string[];
      if (id && missing.length > 0) {
        const r = await input.fetchImpl(`https://api.privy.io/v1/users/${encodeURIComponent(id)}/wallets`, { method: 'POST', headers, body: JSON.stringify({ wallets: missing.map((chain_type) => ({ chain_type })) }) });
        if (r.ok) {
          const added = walletsOf(await r.json());
          w = { evm: w.evm ?? added.evm, solana: w.solana ?? added.solana };
        }
      }
    }
    if (!w.evm && !w.solana) return json(502, { error: 'no-wallet', message: 'No wallet could be found for that email. Try again later.' });
    return json(200, w);
  } catch {
    return json(502, { error: 'upstream', message: 'The email could not be looked up right now. Try again.' });
  }
}
