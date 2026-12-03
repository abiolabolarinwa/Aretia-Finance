import { describe, expect, it } from 'vitest';
import { bindGlobalFetch, resolveEndpoint, runLocal, runsHere } from './_cfLocal';

describe('running the API in Cloudflare, one endpoint at a time', () => {
  it('maps public paths to the endpoint and query Vercel used (vercel.json rewrites)', () => {
    expect(resolveEndpoint('/api/swings-ohlcv')).toEqual({ name: 'swings-data', query: { route: 'ohlcv' } });
    expect(resolveEndpoint('/api/launchbox-run')).toEqual({ name: 'swings-data', query: { route: 'launchbox-run' } });
    expect(resolveEndpoint('/api/v1')).toEqual({ name: 'swings-data', query: { route: 'mi' } });
    expect(resolveEndpoint('/api/v1/pools/search')).toEqual({ name: 'swings-data', query: { route: 'mi', path: 'pools/search' } });
    expect(resolveEndpoint('/api/rpc')).toEqual({ name: 'rpc', query: {} });
    expect(resolveEndpoint('/api/swings-status/')).toEqual({ name: 'swings-status', query: {} });
    expect(resolveEndpoint('/api/game')).toBeNull();
    expect(resolveEndpoint('/api/nope')).toBeNull();
  });

  it('runs an endpoint here only when API_LOCAL lists it (or says all)', () => {
    expect(runsHere('rpc', undefined)).toBe(false);
    expect(runsHere('rpc', '')).toBe(false);
    expect(runsHere('rpc', 'swings-status, rpc')).toBe(true);
    expect(runsHere('swings-data', 'rpc')).toBe(false);
    expect(runsHere('swings-data', 'all')).toBe(true);
  });

  it('hands a handler a Vercel-shaped request and returns what it answered', async () => {
    let seen: { method?: string; query?: unknown; body?: unknown; headers?: Record<string, unknown> } = {};
    const load = async () => ({
      default: (req: { method: string; query: unknown; body: unknown; headers: Record<string, unknown> }, res: { status(n: number): { json(v: unknown): void }; setHeader(k: string, v: string): void }) => {
        seen = req;
        res.setHeader('cache-control', 'no-store');
        res.status(201).json({ ok: true });
      },
    });
    const r = await runLocal(
      new Request('https://aretiafinance.org/api/swings-records?a=1&a=2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 1 }) }),
      load as never,
      { route: 'records' },
      { 'x-aretia-proxy-secret': 's' },
    );
    expect(r.status).toBe(201);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-aretia-api')).toBe('cloudflare');
    expect(await r.json()).toEqual({ ok: true });
    expect(seen.method).toBe('POST');
    expect(seen.query).toEqual({ a: ['1', '2'], route: 'records' });
    expect(seen.body).toEqual({ x: 1 });
    expect(seen.headers?.['x-aretia-proxy-secret']).toBe('s');
  });

  it('runs the real swings-status endpoint through the adapter', async () => {
    process.env.CF_PROXY_SECRET = 'test-secret';
    const r = await runLocal(new Request('https://aretiafinance.org/api/swings-status', { headers: { origin: 'https://aretiafinance.org', host: 'aretiafinance.org' } }), () => import('./swings-status') as never, {}, { 'x-aretia-proxy-secret': 'test-secret', 'x-aretia-client-ip': '1.2.3.4' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type') ?? '').toMatch(/json/);
  });

  it('lets handlers call fetch as a method of another object, as Cloudflare otherwise refuses', async () => {
    const real = globalThis.fetch;
    // Simulates Cloudflare: a fetch that throws unless called with the global as `this`.
    globalThis.fetch = function (this: unknown) {
      if (this !== globalThis && this !== undefined) throw new TypeError('Illegal invocation');
      return Promise.resolve(new Response('ok'));
    } as typeof fetch;
    try {
      bindGlobalFetch();
      const input = { fetchImpl: globalThis.fetch };
      const r = await input.fetchImpl('https://example.org');
      expect(await r.text()).toBe('ok');
    } finally {
      globalThis.fetch = real;
    }
  });
});
