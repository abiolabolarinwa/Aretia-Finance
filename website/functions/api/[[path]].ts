/**
 * Cloudflare Pages Function: the whole API. Every /api/* path is mapped to one of the handlers in api/ and run here; a path that maps
 * to none is answered 404. Shared public reads are kept at Cloudflare's edge, and the last good copy of a list or chart is served
 * (marked old) when a source fails.
 */
import { resolveEndpoint, runLocal, type Endpoint } from '../../api/_cfLocal';
import { bindDb } from '../../api/_boundDb';
import type { D1Like } from '../../api/_d1Rest';

/** The API's own handlers, each loaded only when one of its paths is called. */
const HANDLERS: Record<Endpoint, () => Promise<{ default: (req: never, res: never) => unknown }>> = {
  ramp: () => import('../../api/ramp'),
  'relay-move': () => import('../../api/relay-move'),
  rpc: () => import('../../api/rpc'),
  'swings-0x': () => import('../../api/swings-0x'),
  'swings-data': () => import('../../api/swings-data'),
  'swings-discover': () => import('../../api/swings-discover'),
  'swings-events': () => import('../../api/swings-events'),
  'swings-quote': () => import('../../api/swings-quote'),
  'swings-records': () => import('../../api/swings-records'),
  'swings-status': () => import('../../api/swings-status'),
  'swings-submit': () => import('../../api/swings-submit'),
  'swings-tokens': () => import('../../api/swings-tokens'),
};

type Local = NonNullable<ReturnType<typeof resolveEndpoint>>;
/** Runs one endpoint's handler. Tests swap it for a stand-in API (setApiRunner). */
let runApi = (request: Request, local: Local): Promise<Response> => runLocal(request, HANDLERS[local.name] as never, local.query, {});
/** Tests only: answers every API call with `fn` instead of the real handlers. */
export function setApiRunner(fn: (request: Request) => Promise<Response>): void {
  runApi = (request) => fn(request);
}

interface Env {
  ARETIA_DB?: D1Like;
  /** Comma-separated origins of the native apps that may call the API from inside the app (capacitor://localhost, https://localhost). Empty: no cross-origin access. */
  APP_ORIGINS?: string;
}

/** Public, shared reads that the API marks cacheable (s-maxage), kept at Cloudflare's edge. */
const EDGE_CACHED = new Set(['/api/swings-ohlcv', '/api/swings-market', '/api/swings-checks']);
/** The Marketplace lists also keep a long-lived copy of the last good answer, served (marked old) when the API fails or the source refuses. */
const LAST_GOOD = '/api/swings-market';
const LAST_GOOD_SECONDS = 86_400;
/**
 * The market mood, rising/falling and venues answer takes several seconds to work out. A kept copy up to this old is handed over at once
 * (marked old; the cards show its age) while a new one is worked out behind it, so nobody waits for the sum.
 */
const SERVE_OLD_MS = 6 * 3_600_000;
const workingOut = new Set<string>();
/**
 * Candles keep a day-long copy per pool and candle size (not per time window), served marked old, and cut to the window asked for, when the
 * API or the price service fails or refuses. The free price service allows each caller only a few requests a minute, so a burst of opens
 * (or a quiet minute after one) would otherwise leave the chart empty although the same pool was read a moment ago.
 */
const CANDLES = '/api/swings-ohlcv';
const CANDLES_KEPT_SECONDS = 86_400;
function candlesKey(u: URL): Request | null {
  if (u.pathname !== CANDLES || u.searchParams.has('source')) return null;
  const chain = u.searchParams.get('chain') ?? '';
  const pool = u.searchParams.get('pool') ?? '';
  const q = new URLSearchParams();
  q.set('chain', chain);
  q.set('pool', chain === 'solana' ? pool : pool.toLowerCase());
  for (const k of ['tf', 'agg', 'token', 'currency']) q.set(k, u.searchParams.get(k) ?? '');
  return new Request(`${u.origin}${u.pathname}?${q.toString()}#last-good`, { method: 'GET' });
}
type CandleRow = number[];
const candleRows = (body: unknown): CandleRow[] => {
  const list = (body as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list;
  return Array.isArray(list) ? (list.filter((r) => Array.isArray(r) && r.length >= 6 && Number.isFinite(Number(r[0]))) as CandleRow[]) : [];
};

/**
 * How many seconds an answer may be kept at this edge, or 0 for none. The API also states the number in x-aretia-edge-ttl
 * (api/swings-data.ts). A no-store answer is never kept.
 */
const MAX_EDGE_TTL = 900;
function edgeTtl(res: Response): number {
  const cc = res.headers.get('cache-control') ?? '';
  if (/no-store|private/.test(cc)) return 0;
  const n = Number(res.headers.get('x-aretia-edge-ttl') ?? /s-maxage=(\d+)/.exec(cc)?.[1] ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_EDGE_TTL, Math.floor(n)) : 0;
}
/** A copy to keep: the same answer, told to live ttl seconds in the cache. */
function toKeep(res: Response, ttl: number): Response {
  const h = new Headers(res.headers);
  h.set('cache-control', `public, max-age=${ttl}`);
  h.delete('content-length');
  return new Response(res.body, { status: res.status, headers: h });
}
/** A kept answer handed to a visitor: browsers still keep it only a few seconds. */
function fromKept(hit: Response): Response {
  const out = new Response(hit.body, hit);
  out.headers.set('cache-control', 'public, max-age=5');
  return out;
}

/** The Market Indexer's public read API: every GET under it is shared data, and the answer says how long it may be kept (s-maxage). */
const edgeCacheable = (pathname: string): boolean => EDGE_CACHED.has(pathname) || pathname === '/api/v1' || pathname.startsWith('/api/v1/');

async function handle(context: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }, behind = false): Promise<Response> {
  const { request, env } = context;
  const incoming = new URL(request.url);
  const local = resolveEndpoint(incoming.pathname);
  if (!local) return new Response('{"error":"not-found"}', { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const edge = request.method === 'GET' && edgeCacheable(incoming.pathname) ? (caches as unknown as { default: Cache }).default : null;
  // The cache key is the public URL alone: nothing the visitor sent (cookies, headers) changes a public candle answer.
  const cacheKey = new Request(incoming.toString(), { method: 'GET' });
  // The edge cache is only a speed-up: if reading or writing it fails, the visitor still gets the answer from the API.
  if (edge) {
    try {
      const hit = await edge.match(cacheKey);
      if (hit) return fromKept(hit);
    } catch {
      // fall through to the API
    }
  }
  // Its own address, not only a #fragment: an edge cache may ignore the fragment, and the minute-long copy would then replace the day-long one.
  const lastKey = new Request(`${incoming.toString()}${incoming.search ? '&' : '?'}kept=last-good#last-good`, { method: 'GET' });
  /** The last good list, as a normal answer that says it is old and from when, or null when none was kept. */
  const oldCopy = async (): Promise<Response | null> => {
    if (!edge || request.method !== 'GET') return null;
    const candleCopy = candlesKey(incoming);
    if (candleCopy) {
      try {
        const kept = await edge.match(candleCopy);
        if (!kept) return null;
        const before = Number(incoming.searchParams.get('before'));
        const limit = Math.min(1000, Math.max(1, Math.floor(Number(incoming.searchParams.get('limit')) || 300)));
        // Rows are newest first; only candles that opened at or before the asked-for time belong to this window.
        const rows = candleRows(await kept.json()).filter((r) => !Number.isFinite(before) || r[0]! <= before).slice(0, limit);
        if (rows.length === 0) return null;
        return new Response(JSON.stringify({ data: { attributes: { ohlcv_list: rows } }, source: 'geckoterminal-stale', stale: true }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      } catch {
        return null;
      }
    }
    if (incoming.pathname !== LAST_GOOD) return null;
    try {
      const kept = await edge.match(lastKey);
      if (!kept) return null;
      const body = (await kept.json()) as Record<string, unknown>;
      const at = Number(kept.headers.get('x-aretia-saved'));
      return new Response(JSON.stringify({ ...body, stale: true, at: Number.isFinite(at) && at > 0 ? at : body.at }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    } catch {
      return null;
    }
  };
  if (edge && !behind && context.waitUntil && incoming.pathname === LAST_GOOD && incoming.searchParams.get('src') === 'intel') {
    const old = await oldCopy();
    const at = old ? Number(((await old.clone().json()) as { at?: number }).at) : NaN;
    if (old && Date.now() - at < SERVE_OLD_MS) {
      const key = cacheKey.url;
      if (!workingOut.has(key)) {
        workingOut.add(key);
        context.waitUntil(handle({ request, env }, true).catch(() => undefined).finally(() => workingOut.delete(key)));
      }
      return old;
    }
  }
  let res: Response;
  try {
    // The handler reads its settings from process.env: the Pages settings are handed to it (nodejs_compat).
    const proc = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process;
    if (proc) for (const [k, v] of Object.entries(env as Record<string, unknown>)) if (typeof v === 'string') proc.env[k] = v;
    bindDb(env.ARETIA_DB);
    res = await runApi(request, local);
  } catch (e) {
    // The reason stays in the server log; a thrown message can name an upstream host or setting, so it is not sent to the page.
    console.error('api handler failed', incoming.pathname, e instanceof Error ? e.message : e);
    const old = await oldCopy();
    if (old) return old;
    // Say what failed instead of showing an anonymous gateway page.
    // A 503, not a 502: Cloudflare swaps even a 502 made here for its own plain page, which hides this reason from the chart.
    return new Response(JSON.stringify({ error: 'The API could not be reached' }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  // The API answers a list it could not read as 200 with no rows and an error, so the older copy kept here is better.
  if (incoming.pathname === LAST_GOOD && res.status === 200 && edgeTtl(res) === 0) {
    const failed = await res.clone().json().then((b: { error?: unknown }) => typeof b?.error === 'string').catch(() => false);
    if (failed) {
      const old = await oldCopy();
      if (old) return old;
    }
  }
  if (res.status >= 500 || res.status === 429) {
    const old = await oldCopy();
    if (old) return old;
  }
  // Keep the last good Marketplace list for a day, for the times the source or the API fails.
  if (edge && incoming.pathname === LAST_GOOD && res.status === 200 && edgeTtl(res) > 0) {
    try {
      const copy = res.clone();
      const keepLast = copy.text().then((text) => edge.put(lastKey, new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${LAST_GOOD_SECONDS}`, 'x-aretia-saved': String(Date.now()) } }))).catch(() => undefined);
      if (context.waitUntil) context.waitUntil(keepLast);
      else await keepLast;
    } catch {
      // not kept this time
    }
  }
  // Keep the last good candles of this pool and candle size for a day (never an old or index-built answer, never an empty one).
  const candleKeep = edge && res.status === 200 && edgeTtl(res) > 0 ? candlesKey(incoming) : null;
  if (edge && candleKeep) {
    try {
      const copy = res.clone();
      const keepCandles = copy
        .text()
        .then((text) => {
          const body = JSON.parse(text) as { source?: string; stale?: boolean };
          if (body.source !== 'geckoterminal' || body.stale === true || candleRows(body).length === 0) return undefined;
          return edge.put(candleKeep, new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CANDLES_KEPT_SECONDS}` } }));
        })
        .catch(() => undefined);
      if (context.waitUntil) context.waitUntil(keepCandles);
      else await keepCandles;
    } catch {
      // not kept this time
    }
  }
  // Only an answer the API marked as shareable (a stale or refused one says no-store) is kept.
  const ttl = edge && res.status === 200 ? edgeTtl(res) : 0;
  if (edge && ttl > 0) {
    try {
      const keep = edge.put(cacheKey, toKeep(res.clone(), ttl)).catch(() => undefined);
      if (context.waitUntil) context.waitUntil(keep);
      else await keep;
    } catch {
      // not cached this time
    }
  }
  // A gateway error passed straight through is replaced by Cloudflare's own plain "error code: 502" page, which hides the API's JSON reason
  // from the page. Handing the same status, headers and body on as a new response keeps what the API said.
  if (res.status >= 500 && /json/.test(res.headers.get('content-type') ?? '')) {
    const out = new Headers(res.headers);
    out.set('cache-control', 'no-store');
    out.delete('content-length');
    out.delete('content-encoding');
    // Cloudflare swaps even a re-made 502 or 504 for its own page, so the reason travels as a 503, which it leaves alone.
    return new Response(await res.text(), { status: res.status === 502 || res.status === 504 ? 503 : res.status, headers: out });
  }
  // A plain-text server error would reach the page as an anonymous 502: hand on a JSON 503 that says who failed.
  if (res.status >= 500) return new Response(JSON.stringify({ error: 'The API answered with an error', upstream: res.status }), { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  return res;
}

/**
 * Cross-origin access for the native apps only. The apps load the site from capacitor://localhost or https://localhost, so their API
 * calls are cross-origin. Only the origins listed in APP_ORIGINS get the headers; with none listed the website behaves as before.
 */
export async function onRequest(context: { request: Request; env: Env; waitUntil?: (p: Promise<unknown>) => void }): Promise<Response> {
  const origin = context.request.headers.get('origin') ?? '';
  const allowed = (context.env.APP_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return handle(context);
  const cors: Record<string, string> = { 'access-control-allow-origin': origin, vary: 'Origin' };
  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': context.request.headers.get('access-control-request-headers') ?? 'content-type',
        'access-control-max-age': '86400',
      },
    });
  }
  const res = await handle(context);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}
