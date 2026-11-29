import { beforeEach, describe, expect, it } from 'vitest';
import { handleTransak, resetTransakState, walletAddressesData } from './_transak.js';

const SOL = 'So11111111111111111111111111111111111111112';
const EVM = '0x00000000000000000000000000000000000000aA';
const env = { TRANSAK_API_KEY: 'key', TRANSAK_API_SECRET: 'secret', RPC_ALLOWED_ORIGINS: 'https://aretiafinance.org' };

interface Call { url: string; headers: Record<string, string>; body: Record<string, unknown> }
function fakeTransak(opts: { refuseFirstSession?: boolean } = {}): { f: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  let tokens = 0;
  let sessions = 0;
  const f = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    calls.push(call);
    if (url.endsWith('/partners/api/v2/refresh-token')) return new Response(JSON.stringify({ data: { accessToken: `t${++tokens}`, expiresAt: 4_000_000_000 } }), { status: 200 });
    if (url.endsWith('/api/v2/auth/session')) {
      sessions++;
      if (opts.refuseFirstSession && sessions === 1) return new Response('{}', { status: 401 });
      return new Response(JSON.stringify({ data: { widgetUrl: 'https://global.transak.com?apiKey=key&sessionId=s1' } }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const input = (body: unknown, f: typeof fetch, over = {}) => ({ method: 'POST', origin: 'https://aretiafinance.org', ip: '9.9.9.9', body, env, fetchImpl: f, now: 1_000_000, ...over });

describe('Transak links', () => {
  beforeEach(() => resetTransakState());

  it('lists the connected wallets by Transak network name', () => {
    expect(walletAddressesData(SOL, EVM)).toEqual({ networks: { solana: { address: SOL }, ethereum: { address: EVM }, bsc: { address: EVM }, polygon: { address: EVM }, base: { address: EVM } } });
    expect(walletAddressesData('bad', '0x1')).toBeNull();
  });

  it('creates a one-time session on the server with the wallets locked, and passes the visitor IP', async () => {
    const t = fakeTransak();
    const out = await handleTransak(input({ op: 'url', mode: 'sell', solana: SOL }, t.f));
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body).url).toBe('https://global.transak.com?apiKey=key&sessionId=s1');
    const session = t.calls.find((c) => c.url.endsWith('/auth/session'))!;
    expect(session.url.startsWith('https://api-gateway.transak.com')).toBe(true);
    expect(session.headers['x-user-ip']).toBe('9.9.9.9');
    expect(session.headers['access-token']).toBe('t1');
    const p = session.body.widgetParams as Record<string, unknown>;
    expect(p).toMatchObject({ apiKey: 'key', referrerDomain: 'aretiafinance.org', productsAvailed: 'SELL', disableWalletAddressForm: true });
    expect((p.walletAddressesData as { networks: Record<string, unknown> }).networks.solana).toEqual({ address: SOL });
    // The secret only ever goes to Transak's token endpoint, never into the session request.
    expect(JSON.stringify(session)).not.toContain('secret');
  });

  it('reuses the access token, and refreshes it once when Transak refuses it', async () => {
    const t = fakeTransak({ refuseFirstSession: true });
    expect((await handleTransak(input({ op: 'url', mode: 'buy', evm: EVM }, t.f))).status).toBe(200);
    expect(t.calls.filter((c) => c.url.endsWith('/refresh-token'))).toHaveLength(2);
    await handleTransak(input({ op: 'url', mode: 'buy', evm: EVM }, t.f));
    expect(t.calls.filter((c) => c.url.endsWith('/refresh-token'))).toHaveLength(2);
  });

  it('says whether it is set up, needs a wallet, uses the test environment when asked, and refuses other sites', async () => {
    const t = fakeTransak();
    expect(JSON.parse((await handleTransak(input({ op: 'config' }, t.f))).body)).toEqual({ enabled: true });
    expect(JSON.parse((await handleTransak(input({ op: 'config' }, t.f, { env: {} }))).body)).toEqual({ enabled: false });
    expect((await handleTransak(input({ op: 'url', mode: 'buy' }, t.f))).status).toBe(400);
    expect((await handleTransak(input({ op: 'config' }, t.f, { origin: 'https://evil.example' }))).status).toBe(403);
    const stg = fakeTransak();
    await handleTransak(input({ op: 'url', mode: 'buy', solana: SOL }, stg.f, { env: { ...env, TRANSAK_ENV: 'staging' } }));
    expect(stg.calls[0]!.url.startsWith('https://api-stg.transak.com')).toBe(true);
  });
});
