/**
 * Social posts, stage one (owner 2026-12-13): short text posts by people with an @username, an optional token tag, likes, reports,
 * deleting your own post, and administrators hiding a post. POST /api/social with { op, ... }:
 *   { op: 'feed', before?, limit? }               newest visible posts (anyone; with a session, each says whether you liked it)
 *   { op: 'post', body, token? }                  write a post (session + a chosen @username)
 *   { op: 'like' | 'unlike', id }                 (session)
 *   { op: 'report', id, reason }                  spam | scam | abuse | other (session); 3 different people hide it automatically
 *   { op: 'delete', id }                          your own post (session)
 *   { op: 'hide' | 'unhide', id }                 administrators only (ADMIN_WALLETS)
 * Text is stored and returned as plain text; the page never turns it into HTML or links.
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';
import { sessionSecret } from './_swingsAuth.js';
import type { D1Like } from './_d1Rest.js';
import { profileSession } from './_profiles.js';
import { adminOwners } from './_adminOwners.js';

export interface SocialInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip: string;
  body: unknown;
  db: D1Like;
  env: ProxyEnv & { SWINGS_SESSION_SECRET?: string; APP_ENV?: string; ADMIN_WALLETS?: string };
  now: number;
}
export interface SocialOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}
type Row = Record<string, unknown>;

export const MAX_POST = 280;
/** Posts one profile may write in POST_WINDOW_MS. */
export const POSTS_PER_WINDOW = 5;
export const POST_WINDOW_MS = 10 * 60_000;
/** Different people reporting a post before it is hidden on its own. */
export const AUTO_HIDE_REPORTS = 3;
const CHAINS = new Set(['solana', 'ethereum', 'bnb', 'polygon', 'base', 'robinhood']);
const REASONS = new Set(['spam', 'scam', 'abuse', 'other']);

const json = (status: number, data: unknown, headers: Record<string, string>): SocialOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });
const obj = (v: unknown): Row => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Row) : {});
const randomId = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function all(db: D1Like, sql: string, ...values: unknown[]): Promise<Row[]> {
  return (await db.prepare(sql).bind(...values).all<Row>()).results;
}
async function run(db: D1Like, sql: string, ...values: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...values).run();
}

/** A post's text made safe to store: control characters out, runs of blank lines squeezed, trimmed. Null when empty or too long. Pure. */
export function cleanPost(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!s || [...s].length > MAX_POST) return null;
  return s;
}

/** A token tag, checked: a known network, an address of the right shape and a short symbol. Null when absent or wrong. Pure. */
export function cleanToken(v: unknown): { chain: string; address: string; symbol: string } | null {
  const t = obj(v);
  const chain = typeof t.chain === 'string' ? t.chain : '';
  const address = typeof t.address === 'string' ? t.address.trim() : '';
  const symbol = typeof t.symbol === 'string' ? t.symbol.trim().slice(0, 20) : '';
  if (!CHAINS.has(chain)) return null;
  const ok = chain === 'solana' ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) : /^0x[0-9a-fA-F]{40}$/.test(address);
  if (!ok) return null;
  return { chain, address: chain === 'solana' ? address : address.toLowerCase(), symbol };
}

const FEED_SQL = `select p.id, p.body, p.token_chain, p.token_address, p.token_symbol, p.created_at, p.profile_id,
  pr.username, pr.display_name,
  (select count(*) from social_likes l where l.post_id = p.id) as likes,
  (select count(*) from social_likes l where l.post_id = p.id and l.profile_id = ?) as mine
  from social_posts p join profiles pr on pr.id = p.profile_id
  where p.deleted_at is null and p.hidden_at is null and pr.status = 'active' and p.created_at < ?
  order by p.created_at desc limit ?`;

function postOut(r: Row, me: string | null): Row {
  return {
    id: r.id,
    body: r.body,
    at: Number(r.created_at),
    author: { username: r.username ?? null, displayName: r.display_name ?? null },
    token: r.token_chain ? { chain: r.token_chain, address: r.token_address, symbol: r.token_symbol ?? '' } : null,
    likes: Number(r.likes ?? 0),
    liked: Number(r.mine ?? 0) > 0,
    mine: me !== null && r.profile_id === me,
  };
}

export async function handleSocial(input: SocialInput): Promise<SocialOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type, authorization';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return json(405, { error: 'method' }, { ...headers, allow: 'POST, OPTIONS' });
  if (!allowed) return json(403, { error: 'origin' }, headers);
  const secret = sessionSecret(input.env);
  if (!secret) return json(503, { error: 'not-configured', message: 'Social is not set up on this server yet.' }, headers);
  if (overLimit(`social:${input.ip}`, input.now, 90)) return json(429, { error: 'rate-limit', message: 'Too many requests. Wait a minute.' }, { ...headers, 'retry-after': '60' });
  const body = obj(input.body);
  const op = body.op;
  const db = input.db;
  try {
    const session = input.authorization ? await profileSession(secret, input.authorization, input.now, db) : null;
    const me = session?.profileId ?? null;

    if (op === 'feed') {
      const before = typeof body.before === 'number' && body.before > 0 ? body.before : input.now + 1;
      const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(50, Math.floor(body.limit))) : 30;
      const rows = await all(db, FEED_SQL, me ?? '', before, limit);
      return json(200, { posts: rows.map((r) => postOut(r, me)), signedIn: me !== null }, headers);
    }

    if (!session || !me) return json(401, { error: 'session', message: 'Sign in with your @username to do this.' }, headers);
    const id = typeof body.id === 'string' && /^[0-9a-f]{24}$/.test(body.id) ? body.id : null;

    if (op === 'post') {
      const text = cleanPost(body.body);
      if (!text) return json(400, { error: 'bad-body', message: `Write 1 to ${MAX_POST} characters.` }, headers);
      const token = body.token === undefined || body.token === null ? null : cleanToken(body.token);
      if (body.token && !token) return json(400, { error: 'bad-token', message: 'That token tag is not right.' }, headers);
      const who = (await all(db, 'select username from profiles where id = ?', me))[0];
      if (!who?.username) return json(403, { error: 'no-username', message: 'Choose your @username first.' }, headers);
      const recent = await all(db, 'select count(*) as n from social_posts where profile_id = ? and created_at > ?', me, input.now - POST_WINDOW_MS);
      if (Number(recent[0]?.n ?? 0) >= POSTS_PER_WINDOW) return json(429, { error: 'post-limit', message: 'You are posting a lot. Try again in a few minutes.' }, headers);
      const postId = randomId();
      await run(db, 'insert into social_posts (id, profile_id, body, token_chain, token_address, token_symbol, created_at) values (?, ?, ?, ?, ?, ?, ?)', postId, me, text, token?.chain ?? null, token?.address ?? null, token?.symbol ?? null, input.now);
      const row = (await all(db, FEED_SQL.replace('p.created_at < ?', 'p.created_at < ? and p.id = ?'), me, input.now + 1, postId, 1))[0];
      return json(200, { post: row ? postOut(row, me) : null }, headers);
    }

    if (!id) return json(400, { error: 'bad-id' }, headers);
    const target = (await all(db, 'select id, profile_id, hidden_at, deleted_at from social_posts where id = ?', id))[0];
    if (!target) return json(404, { error: 'not-found' }, headers);

    if (op === 'like' || op === 'unlike') {
      if (target.deleted_at !== null || target.hidden_at !== null) return json(404, { error: 'not-found' }, headers);
      if (op === 'like') await run(db, 'insert into social_likes (post_id, profile_id, created_at) values (?, ?, ?) on conflict do nothing', id, me, input.now);
      else await run(db, 'delete from social_likes where post_id = ? and profile_id = ?', id, me);
      const n = await all(db, 'select count(*) as n from social_likes where post_id = ?', id);
      return json(200, { likes: Number(n[0]?.n ?? 0), liked: op === 'like' }, headers);
    }
    if (op === 'report') {
      const reason = typeof body.reason === 'string' && REASONS.has(body.reason) ? body.reason : null;
      if (!reason) return json(400, { error: 'bad-reason' }, headers);
      if (target.profile_id === me) return json(400, { error: 'own-post' }, headers);
      await run(db, 'insert into social_reports (post_id, profile_id, reason, created_at) values (?, ?, ?, ?) on conflict do nothing', id, me, reason, input.now);
      const n = Number((await all(db, 'select count(*) as n from social_reports where post_id = ?', id))[0]?.n ?? 0);
      if (n >= AUTO_HIDE_REPORTS && target.hidden_at === null) await run(db, "update social_posts set hidden_at = ?, hidden_reason = 'reports' where id = ?", input.now, id);
      return json(200, { reported: true }, headers);
    }
    if (op === 'delete') {
      if (target.profile_id !== me) return json(403, { error: 'not-yours' }, headers);
      await run(db, 'update social_posts set deleted_at = ? where id = ?', input.now, id);
      return json(200, { deleted: true }, headers);
    }
    if (op === 'hide' || op === 'unhide') {
      if (!adminOwners(input.env).has(session.owner)) return json(403, { error: 'admin-only' }, headers);
      if (op === 'hide') await run(db, "update social_posts set hidden_at = ?, hidden_reason = 'admin' where id = ?", input.now, id);
      else await run(db, 'update social_posts set hidden_at = null, hidden_reason = null where id = ?', id);
      return json(200, { hidden: op === 'hide' }, headers);
    }
    return json(400, { error: 'bad-op' }, headers);
  } catch {
    return json(503, { error: 'database', message: 'Posts are not available right now.' }, headers);
  }
}
