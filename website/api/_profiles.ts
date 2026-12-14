/**
 * POST /api/profile: Aretia profiles and usernames, the identity Aretia GiftCard uses to find a recipient (docs/ARETIA_GIFTCARD.md).
 *
 *   { op: 'nonce' }                          a single-use value for the sign-in message (valid five minutes)
 *   { op: 'login', message, signature }      prove control of a wallet. A wallet already on a profile signs in to it. With a valid
 *                                            `Authorization` session, a new wallet is LINKED to that profile; otherwise a new profile
 *                                            is made for it.
 *   { op: 'me' }                             the signed-in profile and its wallets
 *   { op: 'set-username', username }         choose (or, after 30 days, change) the username
 *   { op: 'set-name', displayName }          set or clear the display name
 *   { op: 'unlink', network, address }       remove a wallet (never the last one, never the one signed in with)
 *   { op: 'lookup', query }                  find people by username prefix, exact @username, or wallet address (signed in only)
 *   { op: 'sign-out-all' }                   end every session of this profile, on every device
 *
 * A profile sign-in message has its own wording and is refused by the wallet and game endpoints (and the reverse); a profile token
 * (kind "p1") is refused everywhere else. Nothing here moves funds or touches a key. Data lives in Cloudflare D1 (d1-aretia/), and
 * every query binds its values, so nothing a person sends reaches the SQL text. D1 has no row-level security: every read and write
 * below is scoped to the session's own profile, and `lookup` returns only public facts (username, display name, wallet addresses,
 * which are public on-chain anyway).
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';
import { overBudget } from './_limits.js';
import { LOGIN_WINDOW_MS } from '../src/swings/account/loginMessage.js';
import { loginDomains, openToken, SESSION_MS, sessionSecret, signToken, verifyLogin } from './_swingsAuth.js';
import type { D1Like } from './_d1Rest.js';
import { CHAIN_IDS } from '../src/swings/core/types.js';
import { checkUsername, cleanDisplayName, looksLikeAddress, normaliseUsername, USERNAME_CHANGE_MS } from '../src/profile/username.js';

export interface ProfileInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip: string;
  body: unknown;
  db: D1Like;
  env: ProxyEnv & { SWINGS_SESSION_SECRET?: string; SWINGS_LOGIN_DOMAINS?: string; APP_ENV?: string };
  now: number;
  /** Reads the public Launch Box list (tests pass their own). */
  fetchImpl?: typeof fetch;
}
export interface ProfileOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

type Network = 'evm' | 'solana';
type Row = Record<string, unknown>;
export interface PublicProfile {
  username: string | null;
  displayName: string | null;
  wallets: { network: Network; address: string }[];
}

const TOKEN_KIND = 'p1';
const NONCES_PER_MINUTE = 20;
const LOOKUPS_PER_MINUTE = 30;
/**
 * The first change of username is always free (owner 2026-12-09: early profiles were mixed up by a linking bug). A first choice is
 * stored with username_changed_at = 0, and names chosen before this moment count as first choices; only a change sets the clock.
 */
const FIRST_CHANGE_FREE_BEFORE = Date.UTC(2026, 11, 10);
const locked = (changedAt: number | null, now: number): boolean => changedAt !== null && changedAt >= FIRST_CHANGE_FREE_BEFORE && now < changedAt + USERNAME_CHANGE_MS;
const MAX_WALLETS = 10;
/** Favourites kept per profile (tokens and perps together). */
export const MAX_PROFILE_FAVOURITES = 500;
const FAV_CHAINS = new Set<string>([...CHAIN_IDS, 'hyperliquid']);
const favText = (v: unknown, max: number): string => (typeof v === 'string' ? [...v].filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127 && ch !== '<' && ch !== '>').join('').trim().slice(0, max) : '');
const favIcon = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\/[^\s"'<>]{1,490}$/.test(v) ? v : null);

const randomHex = (bytes: number): string => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (status: number, data: unknown, headers: Record<string, string>): ProfileOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });
const obj = (v: unknown): Row => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Row) : {});
const norm = (network: Network, address: string): string => (network === 'evm' ? address.toLowerCase() : address);

async function all(db: D1Like, sql: string, ...values: unknown[]): Promise<Row[]> {
  return (await db.prepare(sql).bind(...values).all<Row>()).results;
}
async function first(db: D1Like, sql: string, ...values: unknown[]): Promise<Row | null> {
  return (await all(db, sql, ...values))[0] ?? null;
}
async function run(db: D1Like, sql: string, ...values: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...values).run();
}

async function version(db: D1Like, profileId: string): Promise<number> {
  const r = await first(db, 'select version from profile_sessions where profile_id = ?', profileId);
  const v = Number(r?.version ?? 0);
  return Number.isInteger(v) && v > 0 ? v : 0;
}

export function issueProfileSession(secret: string, profileId: string, owner: string, now: number, v: number): { token: string; expiresAt: number } {
  const expiresAt = now + SESSION_MS;
  return { token: signToken(secret, TOKEN_KIND, { p: profileId, o: owner, e: expiresAt, v }), expiresAt };
}

/** The profile (and the wallet signed in with) behind a bearer token, or null when forged, expired or signed out everywhere. */
export async function profileSession(secret: string, authorization: string | null, now: number, db: D1Like): Promise<{ profileId: string; owner: string } | null> {
  const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : null;
  const p = openToken(secret, TOKEN_KIND, bearer);
  if (!p || typeof p.p !== 'string' || typeof p.o !== 'string' || typeof p.e !== 'number' || p.e <= now) return null;
  const v = typeof p.v === 'number' && Number.isInteger(p.v) && p.v >= 0 ? p.v : -1;
  if (v < (await version(db, p.p))) return null;
  const row = await first(db, "select status from profiles where id = ?", p.p);
  if (!row || row.status !== 'active') return null;
  return { profileId: p.p, owner: p.o };
}

async function walletsOf(db: D1Like, profileId: string): Promise<{ network: Network; address: string }[]> {
  return (await all(db, 'select network, address from profile_wallets where profile_id = ? order by verified_at, network', profileId)).map((r) => ({ network: r.network as Network, address: String(r.address) }));
}

async function publicProfile(db: D1Like, row: Row): Promise<PublicProfile> {
  return { username: (row.username as string | null) ?? null, displayName: (row.display_name as string | null) || null, wallets: await walletsOf(db, String(row.id)) };
}

async function me(db: D1Like, profileId: string, now: number): Promise<Row> {
  const row = await first(db, 'select * from profiles where id = ?', profileId);
  if (!row) throw new Error('profile missing');
  const changedAt = row.username_changed_at === null || row.username_changed_at === undefined ? null : Number(row.username_changed_at);
  return {
    ...(await publicProfile(db, row)),
    createdAt: Number(row.created_at),
    // When the username may next be changed (null: it can be changed now, or was never chosen).
    usernameChangeAfter: row.username && locked(changedAt, now) ? changedAt! + USERNAME_CHANGE_MS : null,
  };
}

/** The wallets that launched a token with Aretia, from the public Launch Box list, kept for five minutes. Ethereum-style lower case. */
let creatorCache: { at: number; set: Set<string> } | null = null;
const LAUNCHBOX_URL = 'https://aretiafinance.com/api/launchbox';
export function resetCreatorCache(): void {
  creatorCache = null;
}
async function launchCreators(now: number, fetchImpl: typeof fetch): Promise<Set<string>> {
  if (creatorCache && now - creatorCache.at < 300_000) return creatorCache.set;
  const res = await fetchImpl(LAUNCHBOX_URL, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`launchbox ${res.status}`);
  const body = (await res.json()) as { launches?: { creator?: unknown }[] };
  const set = new Set<string>();
  for (const l of body.launches ?? []) if (typeof l.creator === 'string') set.add(l.creator.startsWith('0x') ? l.creator.toLowerCase() : l.creator);
  creatorCache = { at: now, set };
  return set;
}
const creatorKey = (a: string): string => (a.startsWith('0x') ? a.toLowerCase() : a);

export async function handleProfile(input: ProfileInput): Promise<ProfileOutput> {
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
  if (!secret) return json(503, { error: 'not-configured', message: 'Profiles are not set up on this server yet.' }, headers);
  if (overLimit(`profile:${input.ip}`, input.now)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
  const body = obj(input.body);
  const op = body.op;
  const db = input.db;
  const dbDown = (): ProfileOutput => json(502, { error: 'database', message: 'Profiles are not available right now.' }, headers);

  // Launch Box creators (public): wallet addresses to the @usernames chosen for them, or one @username to its wallets, so a token can say
  // "by @name" and a creator page can live at @name. Only usernames people chose and their own proven wallets; nothing else is returned.
  if (op === 'creators') {
    if (overBudget(`profilecreators:${input.ip}`, input.now, 30)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
    try {
      // Only wallets that launched a token with Aretia are ever named here: anyone else's username and wallets stay private.
      const creators = await launchCreators(input.now, input.fetchImpl ?? ((...a) => fetch(...a)));
      if (typeof body.username === 'string') {
        const u = normaliseUsername(body.username);
        if (!/^[a-z0-9_]{3,20}$/.test(u)) return json(200, { wallets: [] }, headers);
        const rows = await all(db, "select w.address from profile_wallets w join profiles p on p.id = w.profile_id where p.username = ? and p.status = 'active'", u);
        return json(200, { username: u, wallets: rows.map((r) => String(r.address)).filter((a) => creators.has(creatorKey(a))) }, headers);
      }
      const list = Array.isArray(body.addresses) ? body.addresses.filter((a): a is string => typeof a === 'string' && a.length <= 64).slice(0, 100) : [];
      const names: Record<string, string> = {};
      for (const a of list) {
        const kind = looksLikeAddress(a);
        if (!kind || !creators.has(creatorKey(a))) continue;
        const r = (await all(db, "select p.username from profile_wallets w join profiles p on p.id = w.profile_id where w.network = ? and w.address_norm = ? and p.status = 'active' and p.username is not null", kind, norm(kind, a)))[0];
        if (r?.username) names[a] = String(r.username);
      }
      return json(200, { names }, headers);
    } catch {
      return dbDown();
    }
  }

  if (op === 'nonce') {
    if (overBudget(`profilenonce:${input.ip}`, input.now, NONCES_PER_MINUTE)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
    const nonce = randomHex(16);
    try {
      await run(db, 'delete from auth_nonces where expires_at < ?', input.now - 86_400_000);
      await run(db, 'insert into auth_nonces (nonce, created_at, expires_at) values (?, ?, ?)', nonce, input.now, input.now + LOGIN_WINDOW_MS);
    } catch {
      return dbDown();
    }
    return json(200, { nonce, expiresAt: input.now + LOGIN_WINDOW_MS }, headers);
  }

  if (op === 'login') {
    const message = typeof body.message === 'string' ? body.message : '';
    const signature = typeof body.signature === 'string' ? body.signature : '';
    if (!message || message.length > 1000 || !signature || signature.length > 400) return json(400, { error: 'bad-request' }, headers);
    const domains = loginDomains(input.env);
    if (input.env.APP_ENV === 'development') {
      const local = /^http:\/\/((?:localhost|127\.0\.0\.1)(?::\d+)?)$/.exec(input.origin ?? '')?.[1];
      if (local) domains.push(local);
    }
    const check = verifyLogin({ message, signature, domain: domains, now: input.now, purpose: 'profile' });
    if (!check.ok) return json(401, { error: 'sign-in', message: check.reason }, headers);
    const network: Network = check.family;
    const addressNorm = norm(network, check.address);
    try {
      // The nonce is spent first and only once: a replayed signature finds it used.
      const used = await all(db, 'update auth_nonces set used_at = ?, owner = ? where nonce = ? and used_at is null and expires_at > ? returning nonce', input.now, check.owner, check.nonce ?? '', input.now);
      if (used.length !== 1) return json(401, { error: 'sign-in', message: 'That sign-in was already used or has expired. Try again.' }, headers);
      const current = await profileSession(secret, input.authorization, input.now, db);
      const owned = await first(db, 'select profile_id from profile_wallets where network = ? and address_norm = ?', network, addressNorm);
      let profileId: string;
      let created = false;
      let linked = false;
      if (owned) {
        profileId = String(owned.profile_id);
        if (current && current.profileId !== profileId) return json(409, { error: 'wallet-taken', message: 'That wallet already belongs to another Aretia profile.' }, headers);
      } else if (current) {
        profileId = current.profileId;
        const n = await first(db, 'select count(*) as n from profile_wallets where profile_id = ?', profileId);
        if (Number(n?.n ?? 0) >= MAX_WALLETS) return json(409, { error: 'too-many-wallets', message: `A profile can hold up to ${MAX_WALLETS} wallets.` }, headers);
        await run(db, 'insert into profile_wallets (network, address_norm, address, profile_id, verified_at) values (?, ?, ?, ?, ?)', network, addressNorm, check.address, profileId, input.now);
        linked = true;
      } else {
        profileId = crypto.randomUUID();
        await db.batch([
          db.prepare('insert into profiles (id, created_at, updated_at) values (?, ?, ?)').bind(profileId, input.now, input.now),
          db.prepare('insert into profile_wallets (network, address_norm, address, profile_id, verified_at) values (?, ?, ?, ?, ?)').bind(network, addressNorm, check.address, profileId, input.now),
        ]);
        created = true;
      }
      const row = await first(db, 'select status from profiles where id = ?', profileId);
      if (row?.status !== 'active') return json(403, { error: 'suspended', message: 'This profile is not active.' }, headers);
      const session = issueProfileSession(secret, profileId, check.owner, input.now, await version(db, profileId));
      return json(200, { token: session.token, expiresAt: session.expiresAt, network, address: check.address, created, linked, profile: await me(db, profileId, input.now) }, headers);
    } catch (e) {
      // Two sign-ins racing to claim the same new wallet: the second hits the primary key.
      if (/UNIQUE|constraint/i.test(String((e as Error)?.message ?? e))) return json(409, { error: 'wallet-taken', message: 'That wallet was just added to a profile. Try signing in again.' }, headers);
      return dbDown();
    }
  }

  let session: { profileId: string; owner: string } | null;
  try {
    session = await profileSession(secret, input.authorization, input.now, db);
  } catch {
    return dbDown();
  }
  if (!session) return json(401, { error: 'session', message: 'Sign in again to continue.' }, headers);
  const { profileId } = session;

  try {
    if (op === 'me') return json(200, { profile: await me(db, profileId, input.now) }, headers);

    if (op === 'set-username') {
      const c = checkUsername(body.username);
      if (!c.ok) return json(400, { error: 'username', message: c.reason }, headers);
      const row = await first(db, 'select username, username_changed_at from profiles where id = ?', profileId);
      if (row?.username === c.username) return json(200, { profile: await me(db, profileId, input.now) }, headers);
      const changedAt = row?.username_changed_at === null || row?.username_changed_at === undefined ? null : Number(row.username_changed_at);
      if (row?.username && locked(changedAt, input.now)) {
        return json(429, { error: 'username-wait', message: 'You can change your username once every 30 days.', after: (changedAt ?? 0) + USERNAME_CHANGE_MS }, headers);
      }
      try {
        await run(db, 'update profiles set username = ?, username_changed_at = ?, updated_at = ? where id = ?', c.username, row?.username ? input.now : 0, input.now, profileId);
      } catch (e) {
        if (/UNIQUE|constraint/i.test(String((e as Error)?.message ?? e))) return json(409, { error: 'username-taken', message: 'That username is taken.' }, headers);
        throw e;
      }
      return json(200, { profile: await me(db, profileId, input.now) }, headers);
    }

    if (op === 'set-name') {
      const name = cleanDisplayName(body.displayName);
      if (name === null) return json(400, { error: 'name', message: 'Use up to 40 ordinary characters.' }, headers);
      await run(db, 'update profiles set display_name = ?, updated_at = ? where id = ?', name || null, input.now, profileId);
      return json(200, { profile: await me(db, profileId, input.now) }, headers);
    }

    if (op === 'unlink') {
      const network = body.network === 'evm' || body.network === 'solana' ? body.network : null;
      const address = typeof body.address === 'string' ? body.address.trim() : '';
      if (!network || !address) return json(400, { error: 'bad-request' }, headers);
      const addressNorm = norm(network, address);
      if (session.owner === `${network}:${addressNorm}`) return json(400, { error: 'in-use', message: 'You are signed in with this wallet, so it cannot be removed now.' }, headers);
      const n = await first(db, 'select count(*) as n from profile_wallets where profile_id = ?', profileId);
      if (Number(n?.n ?? 0) <= 1) return json(400, { error: 'last-wallet', message: 'A profile needs at least one wallet.' }, headers);
      const gone = await all(db, 'delete from profile_wallets where profile_id = ? and network = ? and address_norm = ? returning network', profileId, network, addressNorm);
      if (gone.length === 0) return json(404, { error: 'not-found' }, headers);
      return json(200, { profile: await me(db, profileId, input.now) }, headers);
    }

    if (op === 'lookup') {
      if (overBudget(`profilelookup:${profileId}`, input.now, LOOKUPS_PER_MINUTE)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
      const q = typeof body.query === 'string' ? body.query.trim() : '';
      if (!q || q.length > 64) return json(400, { error: 'bad-request' }, headers);
      const kind = looksLikeAddress(q);
      let rows: Row[];
      if (kind) {
        rows = await all(db, "select p.* from profile_wallets w join profiles p on p.id = w.profile_id where w.network = ? and w.address_norm = ? and p.status = 'active'", kind, norm(kind, q));
      } else {
        const u = normaliseUsername(q);
        if (!/^[a-z0-9_]{2,20}$/.test(u)) return json(200, { results: [] }, headers);
        // An exact @name first, then names that start with it. `_` is a LIKE wildcard, so it is escaped.
        const exact = q.trim().startsWith('@');
        rows = exact
          ? await all(db, "select * from profiles where username = ? and status = 'active'", u)
          : await all(db, "select * from profiles where username like ? escape '\\' and status = 'active' order by (username = ?) desc, length(username), username limit 10", u.replace(/_/g, '\\_') + '%', u);
      }
      const results: (PublicProfile & { self: boolean })[] = [];
      for (const r of rows) results.push({ ...(await publicProfile(db, r)), self: String(r.id) === profileId });
      return json(200, { results }, headers);
    }

    // Favourites (2026-12-14): kept with the profile, so they follow the person without another sign-in.
    if (op === 'favourites') {
      const rows = await all(db, 'select kind, chain, address, symbol, name, icon, added_at from profile_favourites where profile_id = ? order by added_at desc limit ?', profileId, MAX_PROFILE_FAVOURITES);
      return json(200, { favourites: rows.map((r) => ({ kind: r.kind, chain: r.chain, address: r.address, symbol: r.symbol ?? '', name: r.name ?? '', icon: r.icon ?? null, addedAt: Number(r.added_at) })) }, headers);
    }

    if (op === 'favourite') {
      if (overBudget(`profilefav:${profileId}`, input.now, 120)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
      const kind = body.kind === 'token' || body.kind === 'perp' ? body.kind : null;
      const chain = typeof body.chain === 'string' ? body.chain : '';
      const rawAddress = typeof body.address === 'string' ? body.address.trim() : '';
      if (!kind || !FAV_CHAINS.has(chain) || (kind === 'perp') !== (chain === 'hyperliquid') || !/^[A-Za-z0-9_:.-]{1,100}$/.test(rawAddress)) return json(400, { error: 'bad-request' }, headers);
      const address = kind === 'token' && rawAddress.startsWith('0x') ? rawAddress.toLowerCase() : rawAddress;
      if (body.on === false) {
        await run(db, 'delete from profile_favourites where profile_id = ? and kind = ? and chain = ? and address = ?', profileId, kind, chain, address);
        return json(200, { ok: true }, headers);
      }
      const n = await first(db, 'select count(*) as n from profile_favourites where profile_id = ?', profileId);
      if (Number(n?.n ?? 0) >= MAX_PROFILE_FAVOURITES) return json(409, { error: 'limit', message: `You can keep up to ${MAX_PROFILE_FAVOURITES} favourites.` }, headers);
      const addedAt = typeof body.addedAt === 'number' && Number.isFinite(body.addedAt) && body.addedAt > 0 && body.addedAt <= input.now ? Math.floor(body.addedAt) : input.now;
      await run(db, 'insert into profile_favourites (profile_id, kind, chain, address, symbol, name, icon, added_at) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (profile_id, kind, chain, address) do nothing', profileId, kind, chain, address, favText(body.symbol, 32), favText(body.name, 64), favIcon(body.icon), addedAt);
      return json(200, { ok: true }, headers);
    }

    if (op === 'sign-out-all') {
      const v = (await version(db, profileId)) + 1;
      await run(db, 'insert into profile_sessions (profile_id, version, updated_at) values (?, ?, ?) on conflict (profile_id) do update set version = excluded.version, updated_at = excluded.updated_at', profileId, v, input.now);
      return json(200, { ok: true }, headers);
    }
  } catch {
    return dbDown();
  }
  return json(400, { error: 'bad-request', message: 'Unknown operation.' }, headers);
}
