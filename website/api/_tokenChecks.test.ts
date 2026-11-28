import { beforeEach, describe, expect, it } from 'vitest';
import { handleChecks, publicChecks, resetCheckState, type ChecksInput } from './_tokenChecks.js';

const SOL = 'So11111111111111111111111111111111111111112';
const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SWINGS_SESSION_SECRET: 's', ADMIN_WALLETS: 'solana:' + SOL, RPC_ALLOWED_ORIGINS: 'https://aretiafinance.org' };

function input(over: Partial<ChecksInput>, fetchImpl: typeof fetch): ChecksInput {
  return { method: 'GET', origin: 'https://aretiafinance.org', authorization: null, ip: '1.2.3.4', body: {}, env, fetchImpl, now: 1_000_000, ...over };
}

describe('the Aretia check list', () => {
  beforeEach(() => resetCheckState());

  it('answers the public list, cached for a minute at the edge, and drops malformed rows', async () => {
    const rows = [{ chain: 'solana', address: SOL, granted_at: 5 }, { chain: 'bnb', address: '0xABCDEFabcdef0000000000000000000000000001', granted_at: 6 }, { chain: 'mars', address: 'x', granted_at: 1 }];
    const fetchImpl = (async () => new Response(JSON.stringify(rows), { status: 200 })) as typeof fetch;
    const out = await handleChecks(input({}, fetchImpl));
    expect(out.status).toBe(200);
    expect(out.headers['cache-control']).toContain('s-maxage=60');
    expect(JSON.parse(out.body).checks).toEqual([
      { chain: 'solana', address: SOL, at: 5 },
      { chain: 'bnb', address: '0xabcdefabcdef0000000000000000000000000001', at: 6 },
    ]);
  });

  it('reads "no checks" when the table is not there yet, never an error page', async () => {
    const fetchImpl = (async () => new Response('{"message":"relation does not exist"}', { status: 404 })) as typeof fetch;
    const out = await handleChecks(input({}, fetchImpl));
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body).checks).toEqual([]);
  });

  it('refuses to give or remove the check without the owner session, with the same 404 as an unknown path', async () => {
    let writes = 0;
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') writes++;
      return new Response('[]', { status: 200 });
    }) as typeof fetch;
    for (const op of ['admin-add', 'admin-remove', 'admin-list']) {
      const out = await handleChecks(input({ method: 'POST', body: { op, chain: 'solana', address: SOL } }, fetchImpl));
      expect(out.status).toBe(404);
    }
    const plain = await handleChecks(input({ method: 'POST', body: { op: 'add', chain: 'solana', address: SOL } }, fetchImpl));
    expect(plain.status).toBe(404);
    expect(writes).toBe(0);
  });

  it('keeps only well-formed addresses for each network', () => {
    expect(publicChecks([{ chain: 'ethereum', address: 'not-an-address', granted_at: 1 }])).toEqual([]);
    expect(publicChecks(null)).toEqual([]);
  });
});
