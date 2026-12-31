import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const kept = new Map<string, string>();
const bodies: Record<string, unknown>[] = [];
let status = 200;
beforeEach(() => {
  kept.clear();
  bodies.length = 0;
  status = 200;
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('fetch', async (_u: string, i: RequestInit) => {
    bodies.push(JSON.parse(i.body as string) as Record<string, unknown>);
    return new Response('{}', { status });
  });
});
afterEach(() => vi.unstubAllGlobals());

it('a sign-in by hand is told once as fresh, a return visit is not, and the device keeps its code', async () => {
  const m = await import('./walletSigninAlert');
  await m.signedInHere(async () => 'proof', true);
  await m.signedInHere(async () => 'proof', false);
  expect(bodies.map((b) => b.fresh)).toEqual([true, false]);
  expect(bodies[0]!.device).toMatch(/^[0-9a-f]{32}$/);
  expect(bodies[1]!.device).toBe(bodies[0]!.device);
});

it('a sign-in the server never heard of is still fresh on the next visit', async () => {
  status = 401;
  await (await import('./walletSigninAlert')).signedInHere(async () => 'proof', true);
  vi.resetModules();
  status = 200;
  await (await import('./walletSigninAlert')).signedInHere(async () => 'proof', false);
  expect(bodies.map((b) => b.fresh)).toEqual([true, true]);
});
