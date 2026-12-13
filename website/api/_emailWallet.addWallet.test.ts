import { describe, expect, it, vi } from 'vitest';

vi.mock('./_profiles.js', () => ({ profileSession: async () => ({ profileId: 'p1', owner: 'evm:0x1' }) }));
const { handleEmailWallet } = await import('./_emailWallet');

const env = { RPC_ALLOWED_ORIGINS: 'https://aretiafinance.com', SWINGS_SESSION_SECRET: 's', PRIVY_APP_ID: 'a', PRIVY_APP_SECRET: 'b' };
const embedded = (chain: string, address: string) => ({ type: 'wallet', address, chain_type: chain, wallet_client: 'privy', connector_type: 'embedded' });

describe('email wallet: a signed-up user missing one wallet family', () => {
  it('adds an embedded wallet through the existing-user endpoint and reads it back from the user', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      if (url.endsWith('/users/email/address')) return new Response(JSON.stringify({ id: 'did:privy:1', linked_accounts: [embedded('ethereum', '0xabc')] }));
      return new Response(JSON.stringify({ id: 'did:privy:1', linked_accounts: [embedded('ethereum', '0xabc'), embedded('solana', 'Sol1')] }));
    });
    const out = await handleEmailWallet({ method: 'POST', origin: 'https://aretiafinance.com', authorization: 'Bearer x', ip: '9.9.9.1', db: {} as never, env, body: { op: 'resolve', email: 'a@b.co' }, fetchImpl: fetchImpl as never, now: 1 });
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body)).toEqual({ evm: '0xabc', solana: 'Sol1' });
    expect(calls[1]).toEqual({ url: 'https://api.privy.io/v1/users/did%3Aprivy%3A1/wallets', body: { wallets: [{ chain_type: 'solana' }] } });
    expect(calls.some((c) => c.url === 'https://api.privy.io/v1/wallets')).toBe(false);
  });
});
