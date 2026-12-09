/**
 * Cloudflare Pages Function for /api/record: write-only user records (api/_records.ts). Uses the ARETIA_DB D1 binding; run
 * d1-aretia/0003_user_records.sql once. Country/region/city come from Cloudflare's request.cf, never from the page.
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleRecord } from '../../api/_records';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  ARETIA_DB?: D1Like;
  PRIVY_APP_ID?: string;
  PRIVY_APP_SECRET?: string;
  RPC_ALLOWED_ORIGINS?: string;
}

export async function onRequest(context: { request: Request & { cf?: { country?: string; region?: string; city?: string } }; env: Env }): Promise<Response> {
  const { request, env } = context;
  if (!env.ARETIA_DB) return new Response(null, { status: 204 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  try {
    const out = await handleRecord({
      method: request.method,
      origin: requestOrigin(Object.fromEntries(request.headers)),
      ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
      body,
      db: env.ARETIA_DB,
      env: { PRIVY_APP_ID: env.PRIVY_APP_ID, PRIVY_APP_SECRET: env.PRIVY_APP_SECRET, RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS },
      place: { country: request.cf?.country, region: request.cf?.region, city: request.cf?.city },
      fetchImpl: (...a) => fetch(...a),
      now: Date.now(),
    });
    return new Response(out.status === 204 ? null : out.body, { status: out.status, headers: out.headers });
  } catch {
    // Table not created yet, or D1 busy: records are best-effort and never break the app.
    return new Response(null, { status: 204 });
  }
}
