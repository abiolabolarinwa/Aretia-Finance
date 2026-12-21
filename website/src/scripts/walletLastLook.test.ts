import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lockKey } from '../swings/account/walletLock';
import { KEEP_MS } from './walletBalanceCache';
import { forgetLook, LOOK_KEY, readLook, saveLook } from './walletLastLook';

const mem = (init: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const look = { sol: 'So1Addr', evm: '0xabc', total: '$1,234.56' };
const page = fs.readFileSync(new URL('../pages/wallet/index.astro', import.meta.url), 'utf8');
const script = /<script is:inline>([^\n]*aretia-last-look-v1[^\n]*)<\/script>/.exec(page)?.[1] ?? '';

/** Runs the page's own first-frame script and says what it wrote. */
function firstFrame(store: ReturnType<typeof mem>): { total: string; connected: string | undefined } {
  const total = { textContent: '—' };
  const wapp = { dataset: {} as Record<string, string> };
  const document = { querySelector: (q: string) => (q === '[data-total]' ? total : wapp) };
  new Function('localStorage', 'document', script)(store, document);
  return { total: total.textContent, connected: wapp.dataset.connected };
}

describe("last time's balance", () => {
  it('is there while the device remembers a sign-in, in the app and in the first frame', () => {
    const s = mem({ 'aretia:lastWalletName': 'Phantom' });
    saveLook(s, look);
    expect(readLook(s)).toMatchObject(look);
    expect(firstFrame(s)).toEqual({ total: '$1,234.56', connected: 'true' });
  });

  it('is not shown signed out, when old, broken, or for a locked wallet', () => {
    const now = Date.now();
    const signedOut = mem();
    saveLook(signedOut, look);
    const old = mem({ 'aretia-evm-wallet': 'io.metamask' });
    saveLook(old, look, now - KEEP_MS - 1000);
    const locked = mem({ 'aretia-email-session': '1', [lockKey(look.sol)]: '{}' });
    saveLook(locked, look);
    const broken = mem({ 'aretia-email-session': '1', [LOOK_KEY]: '{bad' });
    const odd = mem({ 'aretia-email-session': '1' });
    saveLook(odd, { ...look, total: '<b>1</b>' });
    for (const s of [signedOut, old, locked, broken, odd]) {
      expect(readLook(s)).toBeNull();
      expect(firstFrame(s)).toEqual({ total: '—', connected: undefined });
    }
  });

  it('is gone after signing out, and stays hidden when the balance is hidden', () => {
    const s = mem({ 'aretia-email-session': '1', 'aretia:hideBalance': '1' });
    saveLook(s, look);
    expect(firstFrame(s).total).toBe('••••');
    forgetLook(s);
    expect(readLook(s)).toBeNull();
  });

  it('is replaced only by a priced, fresh total', () => {
    const app = fs.readFileSync(new URL('./walletApp.ts', import.meta.url), 'utf8');
    expect(app).toMatch(/if \(!pricing && !kept && \(address \|\| evmAccount\)\) saveLook\(/);
  });
});
