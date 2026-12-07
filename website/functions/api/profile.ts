/**
 * Cloudflare Pages Function for /api/profile: Aretia profiles and usernames (the identity Aretia GiftCard finds recipients by).
 * Data in its own Cloudflare D1 database (binding ARETIA_DB, migrations in d1-aretia/). More specific than the catch-all in
 * [[path]].ts, so /api/profile is answered here.
 *
 * Needs, in the Pages project: a D1 binding named ARETIA_DB, the compatibility flag nodejs_compat, and the secret
 * PROFILE_SESSION_SECRET (its own long random value). Until both exist it answers 503. See docs/ARETIA_GIFTCARD.md.
 */
import type { D1Like } from '../../api/_d1Rest';
import { handleProfile } from '../../api/_profiles';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  ARETIA_DB?: D1Like;
  PROFILE_SESSION_SECRET?: string;
  SWINGS_LOGIN_DOMAINS?: string;
  RPC_ALLOWED_ORIGINS?: string;
  /** Set to "development" only on a preview that should accept requests from localhost. */
  PROFILE_ENV?: string;
}

const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  if (!env.ARETIA_DB || !env.PROFILE_SESSION_SECRET) return new Response('{"error":"not-configured","message":"Profiles are not set up on this server yet."}', { status: 503, headers: JSON_HEADERS });
  let body: unknown = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const out = await handleProfile({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    authorization: request.headers.get('authorization'),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    db: env.ARETIA_DB,
    env: {
      SWINGS_SESSION_SECRET: env.PROFILE_SESSION_SECRET,
      SWINGS_LOGIN_DOMAINS: env.SWINGS_LOGIN_DOMAINS,
      RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS,
      APP_ENV: env.PROFILE_ENV === 'development' ? 'development' : 'production',
    },
    now: Date.now(),
  });
  return new Response(out.status === 204 ? null : out.body, { status: out.status, headers: out.headers });
}
