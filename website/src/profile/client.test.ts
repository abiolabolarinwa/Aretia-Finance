import { describe, expect, it } from 'vitest';
import { ProfileClient, ProfileError, walletOn } from './client.js';
import { parseLoginMessage } from '../swings/account/loginMessage.js';

const NOW = 1_800_000_000_000;
function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const profile = { username: null, displayName: null, wallets: [{ network: 'solana' as const, address: 'So1' }] };

describe('ProfileClient', () => {
  it('signs a profile-purpose message, remembers the session, and forgets it on 401', async () => {
    const calls: { body: Record<string, unknown>; auth: string | null }[] = [];
    let status = 200;
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ body, auth: (init.headers as Record<string, string>).authorization ?? null });
      if (status !== 200) return new Response('{"error":"session","message":"Sign in again"}', { status });
      if (body.op === 'nonce') return Response.json({ nonce: 'ab'.repeat(16) });
      if (body.op === 'login') return Response.json({ token: 't1', expiresAt: NOW + 1000, network: 'solana', address: 'So1', profile, created: true, linked: false });
      return Response.json({ profile: { ...profile, username: 'ada' } });
    }) as typeof fetch;
    const s = store();
    const c = new ProfileClient(s, fetchImpl, () => NOW, () => 'aretiafinance.com');
    const signed: string[] = [];
    const session = await c.signIn({ family: 'solana', address: 'So1', sign: async (m) => (signed.push(m), 'sig') });
    expect(parseLoginMessage(signed[0]!)?.purpose).toBe('profile');
    expect(c.saved()?.token).toBe('t1');
    expect((await c.setUsername(session, 'ada')).username).toBe('ada');
    expect(c.saved()?.profile.username).toBe('ada');
    expect(calls.at(-1)?.auth).toBe('Bearer t1');
    status = 401;
    await expect(c.me(session)).rejects.toBeInstanceOf(ProfileError);
    expect(c.saved()).toBeNull();
  });

  it('a network failure is a clear error', async () => {
    const c = new ProfileClient(store(), (async () => {
      throw new TypeError('offline');
    }) as typeof fetch, () => NOW, () => 'x');
    await expect(c.signIn({ family: 'evm', address: '0x', sign: async () => '' })).rejects.toMatchObject({ code: 'network' });
  });

  it('walletOn picks the wallet for a network', () => {
    expect(walletOn(profile, 'solana')).toBe('So1');
    expect(walletOn(profile, 'evm')).toBeNull();
  });
});
