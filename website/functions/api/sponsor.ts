/**
 * Cloudflare Pages Function for /api/sponsor: gas-free Solana trades (api/_sponsor.ts). Needs the D1 binding ARETIA_DB with
 * d1-aretia/0004_sponsored_tx.sql applied, and the secret SOLANA_SPONSOR_SECRET (the fee-payer wallet's secret key, base58).
 * Optional: SPONSOR_DAILY_LAMPORTS (default 500000000 = 0.5 SOL a day), SOLANA_RPC_URL.
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleSponsor } from '../../api/_sponsor';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  ARETIA_DB?: D1Like;
  SOLANA_SPONSOR_SECRET?: string;
  SPONSOR_DAILY_LAMPORTS?: string;
  SOLANA_RPC_URL?: string;
  RPC_ALLOWED_ORIGINS?: string;
  CRON_SECRET?: string;
  RELAY_API_KEY?: string;
}

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  let body: unknown = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const out = await handleSponsor({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    db: env.ARETIA_DB ?? null,
    env: { SOLANA_SPONSOR_SECRET: env.SOLANA_SPONSOR_SECRET, SPONSOR_DAILY_LAMPORTS: env.SPONSOR_DAILY_LAMPORTS, SOLANA_RPC_URL: env.SOLANA_RPC_URL, RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS, CRON_SECRET: env.CRON_SECRET, RELAY_API_KEY: env.RELAY_API_KEY },
    auth: request.headers.get('authorization'),
    reclaim: new URL(request.url).searchParams.get('reclaim') === '1',
    fetchImpl: (...a) => fetch(...a),
    now: Date.now(),
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
