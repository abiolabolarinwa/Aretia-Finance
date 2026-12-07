/**
 * Cloudflare Pages Function for /api/giftcard: Aretia GiftCard records (api/_giftcard.ts). Same D1 database and session secret as
 * /api/profile. Off unless GIFTCARD_ENABLED=1. Networks are usable only where GIFTCARD_CONTRACT_<NETWORK> names a deployed contract
 * (GIFTCARD_TESTNET=1 for the test networks). Optional GIFTCARD_RPC_<NETWORK>: comma-separated https RPC URLs. See docs/ARETIA_GIFTCARD.md.
 *
 * GET /api/giftcard?sweep=1 with `Authorization: Bearer <CRON_SECRET>` re-reads open gifts from their chains (the scheduled pass).
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleGift, sweepGifts, type GiftEnv } from '../../api/_giftcard';
import { requestOrigin } from '../../api/_rpcProxy';
import { pushGiftNotices } from '../../api/_giftPush';
import type { NotifyEnv } from '../../api/_swingsNotify';

interface Env extends Omit<GiftEnv, 'SWINGS_SESSION_SECRET' | 'APP_ENV'>, Omit<NotifyEnv, 'SWINGS_SESSION_SECRET' | 'RPC_ALLOWED_ORIGINS' | 'APP_ENV'> {
  ARETIA_DB?: D1Like;
  PROFILE_SESSION_SECRET?: string;
  PROFILE_ENV?: string;
  CRON_SECRET?: string;
}

const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  if (!env.ARETIA_DB || !env.PROFILE_SESSION_SECRET) return new Response('{"error":"not-configured","message":"GiftCard is not set up on this server yet."}', { status: 503, headers: JSON_HEADERS });
  const giftEnv: GiftEnv = { ...env, SWINGS_SESSION_SECRET: env.PROFILE_SESSION_SECRET, APP_ENV: env.PROFILE_ENV === 'development' ? 'development' : 'production' };
  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.get('sweep') === '1') {
    const secret = env.CRON_SECRET?.trim();
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return new Response('{"error":"unauthorised"}', { status: 401, headers: JSON_HEADERS });
    if (env.GIFTCARD_ENABLED !== '1') return new Response('{"skipped":"off"}', { headers: JSON_HEADERS });
    const swept = await sweepGifts(env.ARETIA_DB, giftEnv, Date.now(), fetch);
    // New notifications (from this pass or from pages that reported) go out through the existing push channels.
    const push = await pushGiftNotices(env.ARETIA_DB, env as NotifyEnv, fetch, Date.now()).catch(() => ({ pushed: 0, skipped: -1 }));
    return new Response(JSON.stringify({ ...swept, push }), { headers: JSON_HEADERS });
  }
  let body: unknown = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const out = await handleGift({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    authorization: request.headers.get('authorization'),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    db: env.ARETIA_DB,
    env: giftEnv,
    now: Date.now(),
    fetchImpl: (...a) => fetch(...a),
  });
  return new Response(out.status === 204 ? null : out.body, { status: out.status, headers: out.headers });
}
