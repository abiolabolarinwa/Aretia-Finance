import { describe, expect, it, vi } from 'vitest';
import { handleRecord, plain } from './_records';

const rows: unknown[][] = [];
const db = { prepare: () => ({ bind: (...a: unknown[]) => ({ run: async () => void rows.push(a) }) }) } as never;
const base = { method: 'POST', origin: 'https://aretiafinance.com', ip: '1', db, env: { RPC_ALLOWED_ORIGINS: 'https://aretiafinance.com', PRIVY_APP_ID: 'a', PRIVY_APP_SECRET: 'b' }, place: { country: 'NG', city: 'Lagos' } as { country: string }, now: 5 };
const SOL = '9KnvxKTxH6Lw9yYbJqM8vJ3gLpCq7QbUjWm2A7tPZr5F';

describe('records', () => {
  it('keeps only plain text', () => expect(plain('<b>hi</b>; 1.5')).toBe('bhi/b 1.5'));
  it('stores the email only when Privy says it owns the wallet', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ linked_accounts: [{ type: 'wallet', address: 'OTHER', chain_type: 'solana', wallet_client: 'privy' }] })));
    rows.length = 0;
    expect((await handleRecord({ ...base, fetchImpl, body: { op: 'seen', address: SOL, network: 'solana', email: 'a@b.co' } })).status).toBe(204);
    expect(rows[0]?.[2]).toBeNull();
    expect(rows[0]?.[3]).toBe('NG');
    expect(rows[0]).not.toContain('Lagos');
    const ok = vi.fn(async () => new Response(JSON.stringify({ linked_accounts: [{ type: 'wallet', address: SOL, chain_type: 'solana', wallet_client: 'privy' }] })));
    await handleRecord({ ...base, fetchImpl: ok, body: { op: 'seen', address: SOL, network: 'solana', email: 'a@b.co' } });
    expect(rows[1]?.[2]).toBe('a@b.co');
  });
  it('saves activity only when the chain shows it', async () => {
    rows.length = 0;
    const act = { op: 'activity', address: SOL, network: 'solana', chain: 'solana', kind: 'swap', tx: '5'.repeat(88) };
    expect((await handleRecord({ ...base, fetchImpl: vi.fn(), verify: async () => 'pending', body: act })).status).toBe(202);
    expect((await handleRecord({ ...base, fetchImpl: vi.fn(), verify: async () => 'no', body: act })).status).toBe(422);
    expect(rows.length).toBe(0);
    expect((await handleRecord({ ...base, fetchImpl: vi.fn(), verify: async () => 'ok', body: act })).status).toBe(204);
    expect(rows.length).toBe(1);
    expect(rows[0]).not.toContain('Lagos');
  });
  it('has no read and refuses other sites', async () => {
    expect((await handleRecord({ ...base, fetchImpl: vi.fn(), body: { op: 'list', address: SOL, network: 'solana' } })).status).toBe(400);
    expect((await handleRecord({ ...base, origin: 'https://x.example', fetchImpl: vi.fn(), body: {} })).status).toBe(403);
  });
});
