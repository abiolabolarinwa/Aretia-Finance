/**
 * Cloudflare Pages Function for /api/launchbox: the public list of tokens made through Aretia Launch (api/_launchbox.ts).
 * Launch Box lives in Cloudflare D1 (binding ARETIA_DB, schema d1-aretia/0006_launchbox.sql, then 0009); nothing here uses Supabase. More specific
 * than the catch-all in [[path]].ts, so this path is answered here. Optional settings: SOLANA_RPC_URL, EVM_RPC_BNB, EVM_RPC_ETHEREUM,
 * EVM_RPC_POLYGON, EVM_RPC_BASE, EVM_RPC_ROBINHOOD (public nodes are used when unset) and CRON_SECRET for the scheduled run.
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleLaunchbox, type LaunchboxEnv } from '../../api/_launchbox';

interface Env extends LaunchboxEnv {
  MI_DATA_URL?: string;
  MI_DATA_SERVICE_ROLE_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ARETIA_DB?: D1Like;
}

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  const out = await handleLaunchbox({
    method: request.method,
    authorization: request.headers.get('authorization'),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    env: { CRON_SECRET: env.CRON_SECRET, SOLANA_RPC_URL: env.SOLANA_RPC_URL, EVM_RPC_BNB: env.EVM_RPC_BNB, EVM_RPC_ETHEREUM: env.EVM_RPC_ETHEREUM, EVM_RPC_POLYGON: env.EVM_RPC_POLYGON, EVM_RPC_BASE: env.EVM_RPC_BASE, EVM_RPC_ROBINHOOD: env.EVM_RPC_ROBINHOOD, MI_DATA_URL: env.MI_DATA_URL, MI_DATA_SERVICE_ROLE_KEY: env.MI_DATA_SERVICE_ROLE_KEY, SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY } as LaunchboxEnv,
    db: env.ARETIA_DB ?? null,
    fetchImpl: (...a) => fetch(...a),
    now: Date.now(),
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
