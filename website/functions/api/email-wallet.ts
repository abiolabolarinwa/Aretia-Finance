/**
 * Cloudflare Pages Function for /api/email-wallet: the Aretia wallet for an email address, so Pay can send to someone by email
 * (api/_emailWallet.ts). Needs the D1 binding ARETIA_DB and PROFILE_SESSION_SECRET (as /api/profile does), plus PRIVY_APP_ID and the
 * secret PRIVY_APP_SECRET from the Privy dashboard. Until they exist it answers 503 and Pay says sending to an email is not set up.
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleEmailWallet } from '../../api/_emailWallet';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  ARETIA_DB?: D1Like;
  PROFILE_SESSION_SECRET?: string;
  PRIVY_APP_ID?: string;
  PRIVY_APP_SECRET?: string;
  RPC_ALLOWED_ORIGINS?: string;
  PROFILE_ENV?: string;
}

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  if (!env.ARETIA_DB) return new Response('{"error":"not-configured","message":"Sending to an email is not set up yet."}', { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  let body: unknown = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const out = await handleEmailWallet({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    authorization: request.headers.get('authorization'),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    db: env.ARETIA_DB,
    env: {
      SWINGS_SESSION_SECRET: env.PROFILE_SESSION_SECRET,
      PRIVY_APP_ID: env.PRIVY_APP_ID,
      PRIVY_APP_SECRET: env.PRIVY_APP_SECRET,
      RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS,
      APP_ENV: env.PROFILE_ENV === 'development' ? 'development' : 'production',
    },
    fetchImpl: (...a) => fetch(...a),
    now: Date.now(),
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
