/**
 * GET /api/swings-poolfind/tokens/v1/<dexscreener chain>/<token>: the token page's pool lookup, asked by Aretia's server instead of by
 * each visitor's browser. The path mirrors DexScreener's own, so the page's parser reads the answer unchanged.
 *
 * Answers are kept for 30 seconds per token and shared by everyone, so a busy token costs DexScreener one request per half minute
 * instead of one per visitor. When DexScreener fails, a recent answer (up to 10 minutes old) is served rather than an error.
 */
import { isOriginAllowed, overLimit } from './_rpcProxy.js';
import { DEXSCREENER_CHAIN } from '../src/swings/charts/pool.js';
import type { TokensInput, TokensOutput } from './_swingsTokens.js';
import { handleMarketPairs } from './_swingsMarketPairs.js';

const FRESH_MS = 30_000;
const STALE_MS = 10 * 60_000;
const MAX_ENTRIES = 5000;
const CHAINS = new Set(Object.values(DEXSCREENER_CHAIN));
const TOKEN = /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
const cache = new Map<string, { at: number; body: string }>();

const json = (status: number, data: unknown, headers: Record<string, string>): TokensOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });

export function resetPoolFindCache(): void {
  cache.clear();
}

export async function handlePoolFind(input: TokensInput): Promise<TokensOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'GET, OPTIONS';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'GET') return json(405, { error: 'method' }, { ...headers, allow: 'GET, OPTIONS' });
  if (!allowed) return json(403, { error: 'origin' }, headers);
  const m = /^tokens\/v1\/([a-z]+)\/([A-Za-z0-9]+)$/.exec(input.query.path ?? '');
  if (!m || !CHAINS.has(m[1]!) || !TOKEN.test(m[2]!)) return json(400, { error: 'bad-request' }, headers);
  const chain = m[1]!;
  const token = m[2]!.startsWith('0x') ? m[2]!.toLowerCase() : m[2]!;
  const key = `${chain}:${token}`;
  const hit = cache.get(key);
  const ok = (body: string): TokensOutput => ({ status: 200, body, headers: { ...headers, 'content-type': 'application/json' } });
  if (hit && input.now - hit.at < FRESH_MS) return ok(hit.body);
  if (overLimit(`poolfind:${input.ip}`, input.now, 60)) return hit ? ok(hit.body) : json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '30' });
  try {
    // Aretia's own Market Indexer, answered in DexScreener's shape; no outside service is asked.
    const res = await handleMarketPairs({ ...input, method: 'GET', query: { src: 'pairs', chain, addresses: token } });
    if (res.status !== 200) throw new Error(String(res.status));
    const body = res.body;
    JSON.parse(body);
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: input.now, body });
    return ok(body);
  } catch {
    if (hit && input.now - hit.at < STALE_MS) return ok(hit.body);
    return json(502, { error: 'upstream' }, headers);
  }
}
