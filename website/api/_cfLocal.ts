/**
 * Runs the API's own handlers inside Cloudflare (the Pages Function in functions/api/[[path]].ts), so the API can move off Vercel one
 * endpoint at a time. Each handler in api/ takes a small Vercel-shaped request (method, headers, query, body) and response (status,
 * setHeader, json, send); this builds those from a Fetch Request and turns what the handler wrote back into a Response.
 *
 * Which endpoints run here is the Pages setting API_LOCAL: a comma-separated list of endpoint names (e.g. "swings-status,rpc"), or
 * "all". Anything not listed is still forwarded to Vercel, so moving an endpoint, or moving it back, is a settings change.
 * The handlers read process.env: the Pages project needs the nodejs_compat flag, and the same secrets as Vercel.
 */

/** Vercel's rewrites (vercel.json), as the endpoint name and the query each public path adds. */
const REWRITES: Record<string, { name: string; query: Record<string, string> }> = Object.fromEntries(
  (
    [
      ['swings-candles', 'candles'], ['swings-ohlcv', 'ohlcv'], ['swings-trades', 'trades'], ['swings-pools', 'pools'], ['swings-market', 'market'],
      ['swings-account', 'account'], ['swings-radar', 'radar'], ['swings-referrals', 'referrals'], ['swings-notify', 'notify'],
      ['swings-alerts-run', 'alerts-run'], ['swings-beacon', 'beacon'], ['swings-admin', 'admin'], ['swings-upload', 'upload'], ['swings-meta', 'meta'],
      ['swings-profiles', 'profiles'], ['swings-checks', 'checks'], ['swings-onramp', 'onramp'], ['swings-transak', 'transak'], ['card-buy', 'card-buy'], ['mi-run', 'mi-run'],
      ['swings-mi-admin', 'mi-admin'], ['launchbox', 'launchbox'], ['launchbox-run', 'launchbox-run'],
    ] as const
  ).map(([path, route]) => [`/api/${path}`, { name: 'swings-data', query: { route } }]),
);

/** The endpoint files in api/ that can run here. */
export const ENDPOINTS = ['ramp', 'relay-move', 'rpc', 'swings-0x', 'swings-data', 'swings-discover', 'swings-events', 'swings-quote', 'swings-records', 'swings-status', 'swings-submit', 'swings-tokens'] as const;
export type Endpoint = (typeof ENDPOINTS)[number];

/** The endpoint a public /api path is served by, and the query its rewrite adds; null when there is none. Pure. */
export function resolveEndpoint(pathname: string): { name: Endpoint; query: Record<string, string> } | null {
  const p = pathname.replace(/\/+$/, '');
  if (REWRITES[p]) return REWRITES[p] as { name: Endpoint; query: Record<string, string> };
  if (p === '/api/v1') return { name: 'swings-data', query: { route: 'mi' } };
  if (p.startsWith('/api/v1/')) return { name: 'swings-data', query: { route: 'mi', path: p.slice('/api/v1/'.length) } };
  const m = /^\/api\/([a-z0-9-]+)$/.exec(p);
  return m && (ENDPOINTS as readonly string[]).includes(m[1]!) ? { name: m[1] as Endpoint, query: {} } : null;
}

/** Whether the endpoint runs here, from API_LOCAL ("all" or a comma-separated list). Pure. */
export function runsHere(name: string, setting: string | undefined): boolean {
  const list = (setting ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('all') || list.includes(name);
}

type HeaderBag = Record<string, string | string[] | undefined>;
interface LocalReq {
  method: string;
  headers: HeaderBag;
  query: Record<string, string | string[]>;
  body?: unknown;
  url: string;
}
type Handler = (req: LocalReq, res: unknown) => unknown;

const BOUND = Symbol.for('aretia.boundFetch');
/** Makes the global fetch callable as a method of any object (see runLocal). Does nothing when the current fetch is already wrapped. */
export function bindGlobalFetch(): void {
  const current = globalThis.fetch as typeof fetch & { [BOUND]?: true };
  if (typeof current !== 'function' || current[BOUND]) return;
  const wrapped = ((...args: Parameters<typeof fetch>) => current.apply(globalThis, args)) as typeof fetch & { [BOUND]?: true };
  wrapped[BOUND] = true;
  globalThis.fetch = wrapped;
}

/** Calls one handler with a Vercel-shaped request built from `request`, and returns what it answered. */
export async function runLocal(
  request: Request,
  load: () => Promise<{ default: Handler }>,
  extraQuery: Record<string, string>,
  extraHeaders: Record<string, string>,
): Promise<Response> {
  const url = new URL(request.url);
  const headers: HeaderBag = {};
  request.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  for (const [k, v] of Object.entries(extraHeaders)) headers[k.toLowerCase()] = v;
  const query: Record<string, string | string[]> = {};
  url.searchParams.forEach((v, k) => {
    const prev = query[k];
    query[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  });
  Object.assign(query, extraQuery);
  let body: unknown;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const text = await request.text();
    // As on Vercel: a JSON body arrives parsed, anything else as text.
    const type = request.headers.get('content-type') ?? '';
    if (/application\/json/i.test(type) && text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    } else body = text || undefined;
  }
  const out = { status: 200, headers: new Headers(), body: '' as string | Uint8Array, done: false };
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      if (Array.isArray(value)) {
        out.headers.delete(name);
        for (const v of value) out.headers.append(name, String(v));
      } else out.headers.set(name, String(value));
      return res;
    },
    getHeader(name: string) {
      return out.headers.get(name) ?? undefined;
    },
    json(value: unknown) {
      if (!out.headers.has('content-type')) out.headers.set('content-type', 'application/json; charset=utf-8');
      out.body = JSON.stringify(value);
      out.done = true;
      return res;
    },
    send(value: unknown) {
      if (value instanceof Uint8Array) out.body = value;
      else if (typeof value === 'string') out.body = value;
      else if (value !== undefined && value !== null) {
        if (!out.headers.has('content-type')) out.headers.set('content-type', 'application/json; charset=utf-8');
        out.body = JSON.stringify(value);
      }
      out.done = true;
      return res;
    },
    end(value?: unknown) {
      if (typeof value === 'string' || value instanceof Uint8Array) out.body = value;
      out.done = true;
      return res;
    },
  };
  // The handlers pass the global fetch along as `fetchImpl` and call it as a method of their input object. Cloudflare's runtime refuses
  // a fetch called with any `this` but the global ("Illegal invocation"); Node allows it. A fetch bound to the global works both ways.
  bindGlobalFetch();
  const mod = await load();
  await mod.default({ method: request.method, headers, query, body, url: url.pathname + url.search }, res);
  // Says where the answer was made, so a move can be checked from the browser (Network tab, response headers).
  out.headers.set('x-aretia-api', 'cloudflare');
  const status = out.status;
  const noBody = request.method === 'HEAD' || status === 204 || status === 304;
  return new Response(noBody ? null : (out.body as BodyInit), { status, headers: out.headers });
}
