import { describe, expect, it, vi } from 'vitest';
import { cleanEmail, handleEmailWallet, walletsOf } from './_emailWallet';

const base = { method: 'POST', origin: 'https://aretiafinance.com', authorization: 'Bearer x', db: {} as never, now: 1, env: { RPC_ALLOWED_ORIGINS: 'https://aretiafinance.com', SWINGS_SESSION_SECRET: 's' } };

describe('email wallet', () => {
  it('cleans emails', () => {
    expect(cleanEmail('  Ab@Example.COM ')).toBe('ab@example.com');
    expect(cleanEmail('not-an-email')).toBeNull();
    expect(cleanEmail('a@b')).toBeNull();
  });
  it('reads Privy embedded wallets only', () => {
    expect(walletsOf({ linked_accounts: [
      { type: 'email', address: 'a@b.co' },
      { type: 'wallet', address: '0xabc', chain_type: 'ethereum', wallet_client: 'privy' },
      { type: 'wallet', address: '0xother', chain_type: 'ethereum', wallet_client: 'metamask' },
      { type: 'wallet', address: 'Sol1', chain_type: 'solana', wallet_client_type: 'privy' },
    ] })).toEqual({ evm: '0xabc', solana: 'Sol1' });
  });
  it('is off without the Privy secret', async () => {
    const out = await handleEmailWallet({ ...base, body: { op: 'resolve', email: 'a@b.co' }, fetchImpl: vi.fn() as never });
    expect(out.status).toBe(503);
  });
  it('refuses other sites', async () => {
    const out = await handleEmailWallet({ ...base, origin: 'https://evil.example', env: { ...base.env, PRIVY_APP_ID: 'a', PRIVY_APP_SECRET: 'b' }, body: { op: 'resolve', email: 'a@b.co' }, fetchImpl: vi.fn() as never });
    expect(out.status).toBe(403);
  });
});
