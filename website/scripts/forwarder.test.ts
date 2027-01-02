import { describe, expect, it } from 'vitest';
import { onRequest, setApiRunner } from '../functions/api/[[path]].js';

// The API's answers come from whatever each test puts in globalThis.fetch.
setApiRunner((request) => globalThis.fetch(request));

/** A stand-in for the edge cache: it keeps what is put and gives it back by URL. */
function fakeCache(): { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void>; expireFresh(): void } {
  const store = new Map<string, Response>();
  return {
    async match(r) {
      return store.get(r.url)?.clone();
    },
    async put(r, res) {
      store.set(r.url, res.clone());
    },
    /** A minute passes: the short-lived copies go, the day-long ones stay. */
    expireFresh() {
      for (const k of [...store.keys()]) if (!k.endsWith('#last-good')) store.delete(k);
    },
  };
}

describe('the API forwarder keeps the last good Marketplace list', () => {
  const env = {};
  const good = JSON.stringify({ rows: [{ symbol: 'A' }], stale: false, at: 1 });
  const call = (url: string) => onRequest({ request: new Request(url), env });

  it('serves it, marked old, when the API answers an error or cannot be reached', async () => {
    const cache = fakeCache();
    (globalThis as unknown as { caches: unknown }).caches = { default: cache };
    const real = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(good, { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
      expect((await call('https://x.org/api/swings-market?kind=top&chain=bnb')).status).toBe(200);
      // another list has nothing kept: the error stays an error (a 503, which Cloudflare leaves alone)
      globalThis.fetch = (async () => new Response('{"error":"source"}', { status: 502 })) as typeof fetch;
      expect((await call('https://x.org/api/swings-market?kind=new&chain=bnb')).status).toBe(503);
      cache.expireFresh();
      // the short-lived copy is gone; the long-lived one answers the error
      const err = await call('https://x.org/api/swings-market?kind=top&chain=bnb');
      expect(err.status).toBe(200);
      expect(await err.json()).toMatchObject({ rows: [{ symbol: 'A' }], stale: true });
      globalThis.fetch = (async () => {
        throw new Error('down');
      }) as typeof fetch;
      expect((await call('https://x.org/api/swings-market?kind=top&chain=bnb')).status).toBe(200);
    } finally {
      globalThis.fetch = real;
    }
  });

  it('hands over the kept market mood answer at once and works out a new one behind it, once', async () => {
    const cache = fakeCache();
    (globalThis as unknown as { caches: unknown }).caches = { default: cache };
    const real = globalThis.fetch;
    const url = 'https://x.org/api/swings-market?src=intel';
    try {
      let n = 0;
      globalThis.fetch = (async () => new Response(JSON.stringify({ n: ++n }), { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
      const behind: Promise<unknown>[] = [];
      const ask = (): Promise<Response> => onRequest({ request: new Request(url), env, waitUntil: (p) => void behind.push(p) });
      expect(await (await ask()).json()).toEqual({ n: 1 });
      await Promise.all(behind);
      cache.expireFresh();
      const both = await Promise.all([ask(), ask()]);
      for (const r of both) expect(await r.json()).toMatchObject({ n: 1, stale: true });
      await Promise.all(behind);
      expect(n).toBe(2);
      expect(await (await ask()).json()).toEqual({ n: 2 });
    } finally {
      globalThis.fetch = real;
    }
  });

  it('hands on the API’s JSON reason when it answers a gateway error', async () => {
    (globalThis as unknown as { caches: unknown }).caches = { default: fakeCache() };
    const real = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response('{"error":"source","retryAfter":36}', { status: 502, headers: { 'content-type': 'application/json', 'content-length': '9999' } })) as typeof fetch;
      const out = await call('https://x.org/api/swings-ohlcv?chain=solana&pool=P');
      expect(out.status).toBe(503);
      expect(out.headers.get('content-type')).toContain('json');
      expect(await out.json()).toEqual({ error: 'source', retryAfter: 36 });
    } finally {
      globalThis.fetch = real;
    }
  });

  describe('candles', () => {
    const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => [from - i * 900, 1, 2, 0.5, 1.5, 10]);
    const answer = (list: number[][], source = 'geckoterminal') => JSON.stringify({ data: { attributes: { ohlcv_list: list } }, source, stale: false });
    const url = (before: number, extra = '') => `https://x.org/api/swings-ohlcv?chain=bnb&pool=0xABC&tf=minute&agg=15&before=${before}&limit=3&token=base&currency=usd${extra}`;

    it('serves the last good candles of the pool, cut to the window asked for and marked old, when the price service fails for a new window', async () => {
      const cache = fakeCache();
      (globalThis as unknown as { caches: unknown }).caches = { default: cache };
      const real = globalThis.fetch;
      try {
        globalThis.fetch = (async () => new Response(answer(rows(9000, 10)), { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
        expect((await call(url(9900))).status).toBe(200);
        cache.expireFresh();
        globalThis.fetch = (async () => new Response('{"error":"source","upstream":429}', { status: 502, headers: { 'content-type': 'application/json' } })) as typeof fetch;
        const out = await call(url(8100)); // a different window, never seen
        expect(out.status).toBe(200);
        const body = (await out.json()) as { stale: boolean; source: string; data: { attributes: { ohlcv_list: number[][] } } };
        expect(body.stale).toBe(true);
        expect(body.source).toBe('geckoterminal-stale');
        expect(body.data.attributes.ohlcv_list.map((r) => r[0])).toEqual([8100, 7200, 6300]); // only candles at or before the asked-for time, limit 3
        // the pool's address is compared without case; a window older than anything kept has no stale answer
        globalThis.fetch = (async () => {
          throw new Error('down');
        }) as typeof fetch;
        expect((await call(url(8100).replace('0xABC', '0xabc'))).status).toBe(200);
        expect((await call(url(100))).status).toBe(503);
      } finally {
        globalThis.fetch = real;
      }
    });

    it('does not keep an empty answer, or one built from Aretia\'s own index', async () => {
      const cache = fakeCache();
      (globalThis as unknown as { caches: unknown }).caches = { default: cache };
      const real = globalThis.fetch;
      try {
        globalThis.fetch = (async () => new Response(answer([]), { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
        await call(url(9900));
        globalThis.fetch = (async () => new Response(answer(rows(9000, 5), 'aretia-index'), { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
        await call(url(9901));
        cache.expireFresh();
        globalThis.fetch = (async () => new Response('{"error":"source"}', { status: 502, headers: { 'content-type': 'application/json' } })) as typeof fetch;
        expect((await call(url(9902))).status).toBe(503);
      } finally {
        globalThis.fetch = real;
      }
    });

    it('turns a plain-text gateway error or an unreachable API into a JSON 503 that says who failed', async () => {
      (globalThis as unknown as { caches: unknown }).caches = { default: fakeCache() };
      const real = globalThis.fetch;
      try {
        globalThis.fetch = (async () => new Response('Bad gateway', { status: 502, headers: { 'content-type': 'text/plain' } })) as typeof fetch;
        const a = await call(url(7000));
        expect(a.status).toBe(503);
        expect(await a.json()).toEqual({ error: 'The API answered with an error', upstream: 502 });
        globalThis.fetch = (async () => {
          throw new Error('connection lost');
        }) as typeof fetch;
        const b = await call(url(7001));
        expect(b.status).toBe(503);
        expect(await b.json()).toEqual({ error: 'The API could not be reached' }); // the thrown message stays in the server log
      } finally {
        globalThis.fetch = real;
      }
    });
  });

  it('serves the kept list when the API says it could not read one', async () => {
    (globalThis as unknown as { caches: unknown }).caches = { default: fakeCache() };
    const real = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(good, { status: 200, headers: { 'cache-control': 'public, s-maxage=60' } })) as typeof fetch;
      await call('https://x.org/api/swings-market?kind=top&chain=base');
      globalThis.fetch = (async () => new Response('{"rows":[],"stale":true,"error":"source"}', { status: 200, headers: { 'cache-control': 'no-store' } })) as typeof fetch;
      const url = 'https://x.org/api/swings-market?kind=top&chain=base&v=2';
      expect(await (await call(url)).json()).toMatchObject({ error: 'source' });
      const same = await call('https://x.org/api/swings-market?kind=top&chain=base');
      expect(await same.json()).toMatchObject({ rows: [{ symbol: 'A' }] });
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('the API forwarder lets the native apps call it, and only them', () => {
  const env = { APP_ORIGINS: 'capacitor://localhost, https://localhost' };
  const withFetch = async (run: () => Promise<void>): Promise<void> => {
    (globalThis as unknown as { caches: unknown }).caches = { default: { match: async () => undefined, put: async () => undefined } };
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response('{"ok":true}', { status: 200 })) as typeof fetch;
    try {
      await run();
    } finally {
      globalThis.fetch = real;
    }
  };

  it('answers the preflight and adds the headers for a listed app origin', async () => {
    await withFetch(async () => {
      const pre = await onRequest({ request: new Request('https://x.org/api/swings-account', { method: 'OPTIONS', headers: { origin: 'capacitor://localhost', 'access-control-request-headers': 'content-type,authorization' } }), env });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
      expect(pre.headers.get('access-control-allow-headers')).toBe('content-type,authorization');
      const res = await onRequest({ request: new Request('https://x.org/api/swings-account', { method: 'POST', body: '{}', headers: { origin: 'https://localhost' } }), env });
      expect(res.headers.get('access-control-allow-origin')).toBe('https://localhost');
      expect(await res.json()).toEqual({ ok: true });
    });
  });

  it('adds nothing for other origins, or when no app origin is configured', async () => {
    await withFetch(async () => {
      const other = await onRequest({ request: new Request('https://x.org/api/swings-market', { headers: { origin: 'https://evil.example' } }), env });
      expect(other.headers.get('access-control-allow-origin')).toBeNull();
      const none = await onRequest({ request: new Request('https://x.org/api/swings-market', { headers: { origin: 'capacitor://localhost' } }), env: {} });
      expect(none.headers.get('access-control-allow-origin')).toBeNull();
    });
  });
});

describe('the API forwarder keeps shared answers at the edge', () => {
  const env = {};
  it('keeps an answer by the x-aretia-edge-ttl header and serves the next visitor from the edge, for a few seconds in a browser', async () => {
    const cache = fakeCache();
    (globalThis as unknown as { caches: unknown }).caches = { default: cache };
    const real = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        return new Response('{"data":[1]}', { status: 200, headers: { 'cache-control': 'public, max-age=5', 'x-aretia-edge-ttl': '30' } });
      }) as typeof fetch;
      const url = 'https://x.org/api/v1/pools/top?chain=solana';
      expect((await onRequest({ request: new Request(url), env })).status).toBe(200);
      const again = await onRequest({ request: new Request(url), env });
      expect(calls).toBe(1);
      expect(again.headers.get('cache-control')).toBe('public, max-age=5');
      expect(await again.json()).toEqual({ data: [1] });
    } finally {
      globalThis.fetch = real;
    }
  });
  it('never keeps a no-store answer or one with no lifetime', async () => {
    const cache = fakeCache();
    (globalThis as unknown as { caches: unknown }).caches = { default: cache };
    const real = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        return new Response('{}', { status: 200, headers: { 'cache-control': 'no-store', 'x-aretia-edge-ttl': '30' } });
      }) as typeof fetch;
      const url = 'https://x.org/api/v1/status';
      await onRequest({ request: new Request(url), env });
      await onRequest({ request: new Request(url), env });
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = real;
    }
  });
});
