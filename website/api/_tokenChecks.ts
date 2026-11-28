/**
 * The Aretia check (lemon-green check mark beside a token's name), the server side. Only the owner gives or removes it.
 *
 *   GET  /api/swings-checks                                    (public, cached) every token that carries the check: [{ chain, address, at }]
 *   POST /api/swings-checks { op: 'admin-list' }               (owner only) the same list with who gave it and the note
 *        { op: 'admin-add', chain, address, note? }            (owner only) give the check
 *        { op: 'admin-remove', chain, address }                (owner only) take it away
 *
 * Anything that is not the owner gets the same 404 as an unknown path. Nothing here charges, ranks or sorts anything.
 */
import { supabaseBase } from '../src/swings/tokens/supabaseAuth.js';
import { isOriginAllowed, overLimit } from './_rpcProxy.js';
import { rest } from './_swingsAccount.js';
import { authenticateAdmin, type AdminEnv } from './_adminStats.js';
import { profileAddress } from '../src/swings/profiles/core.js';

export interface ChecksInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip: string;
  body: unknown;
  env: AdminEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface ChecksOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}
export interface PublicCheck {
  chain: string;
  address: string;
  at: number;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const json = (status: number, data: unknown, headers: Record<string, string>): ChecksOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });
const enc = encodeURIComponent;
const NOT_FOUND: ChecksOutput = { status: 404, body: '{"error":"not-found"}', headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } };
const CACHE_MS = 60_000;
let cache: { at: number; list: PublicCheck[] } | null = null;
export function resetCheckState(): void {
  cache = null;
}

function database(env: AdminEnv): { base: string; key: string } | null {
  const base = supabaseBase(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return base && key ? { base, key } : null;
}

/** Rows from the database to the public shape; anything malformed is dropped. */
export function publicChecks(rows: unknown): PublicCheck[] {
  if (!Array.isArray(rows)) return [];
  const out: PublicCheck[] = [];
  for (const r of rows) {
    const o = obj(r);
    const where = profileAddress(o.chain, o.address);
    const at = Number(o.granted_at);
    if (where && Number.isFinite(at)) out.push({ chain: where.chain, address: where.address, at });
  }
  return out;
}

async function handleGet(input: ChecksInput, headers: Record<string, string>): Promise<ChecksOutput> {
  if (overLimit(`checks:${input.ip}`, input.now)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '30' });
  const cached = { ...headers, 'cache-control': 'public, s-maxage=60, stale-while-revalidate=300' };
  if (cache && input.now - cache.at < CACHE_MS) return json(200, { checks: cache.list }, cached);
  const d = database(input.env);
  if (!d) return json(200, { checks: [], setup: 'not-configured' }, headers);
  try {
    const rows = await rest(d.base, d.key, input.fetchImpl).call('token_checks?select=chain,address,granted_at&order=granted_at.desc&limit=5000');
    const list = publicChecks(rows);
    cache = { at: input.now, list };
    return json(200, { checks: list }, cached);
  } catch {
    // The table not being there yet (the migration not run) reads as "no checks", never as an error page.
    return json(200, { checks: cache?.list ?? [], stale: true }, headers);
  }
}

async function handleAdminOp(input: ChecksInput, headers: Record<string, string>): Promise<ChecksOutput> {
  const auth = await authenticateAdmin(input);
  if (!auth) return NOT_FOUND;
  const { db, owner } = auth;
  const body = obj(input.body);
  const write = { 'content-type': 'application/json', prefer: 'return=minimal' };
  try {
    if (body.op === 'admin-list') {
      const rows = await db.call('token_checks?select=chain,address,granted_at,granted_by,note&order=granted_at.desc&limit=5000');
      return json(200, { checks: Array.isArray(rows) ? rows : [] }, headers);
    }
    const where = profileAddress(body.chain, body.address);
    if (!where) return json(400, { error: 'bad-request', message: 'That is not a token address on that network.' }, headers);
    if (body.op === 'admin-add') {
      const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 300) : null;
      await db.call('token_checks?on_conflict=chain,address', {
        method: 'POST',
        headers: { ...write, prefer: 'return=minimal,resolution=merge-duplicates' },
        body: JSON.stringify({ chain: where.chain, address: where.address, granted_at: input.now, granted_by: owner, note }),
      });
      cache = null;
      return json(200, { ok: true }, headers);
    }
    if (body.op === 'admin-remove') {
      await db.call(`token_checks?chain=eq.${enc(where.chain)}&address=eq.${enc(where.address)}`, { method: 'DELETE', headers: write });
      cache = null;
      return json(200, { ok: true }, headers);
    }
    return json(400, { error: 'bad-request' }, headers);
  } catch {
    return json(502, { error: 'database', message: 'The check list could not be reached right now. If the table is new, run the server update first.' }, headers);
  }
}

export async function handleChecks(input: ChecksInput): Promise<ChecksOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  if (input.method === 'GET') return handleGet(input, headers);
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type, authorization';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return json(405, { error: 'method' }, { ...headers, allow: 'GET, POST, OPTIONS' });
  const op = obj(input.body).op;
  if (typeof op === 'string' && op.startsWith('admin-')) return handleAdminOp(input, headers);
  return NOT_FOUND;
}
