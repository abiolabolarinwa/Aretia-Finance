import { describe, expect, it } from 'vitest';
import { arcOnrampShown, arcUsdc, cardTestAsked, notCompletedText } from './walletArcOnramp';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("Circle's card window in Deposit", () => {
  it('never shows the sandbox to someone who did not ask for the test', () => {
    expect(arcOnrampShown({ on: true, mode: 'sandbox' }, false)).toBe(false);
    expect(arcOnrampShown({ on: true, mode: 'sandbox' }, true)).toBe(true);
    expect(arcOnrampShown({ on: true, mode: 'live' }, false)).toBe(true);
    expect(arcOnrampShown(null, true)).toBe(false);
  });

  it('remembers the test link until it is turned off', () => {
    const s = memory();
    expect(cardTestAsked('', s)).toBe(false);
    expect(cardTestAsked('?cardtest=1', s)).toBe(true);
    expect(cardTestAsked('', s)).toBe(true);
    expect(cardTestAsked('?cardtest=0', s)).toBe(false);
  });

  it("reads the wallet's own USDC on Arc's test network, and says null when it cannot", async () => {
    let asked = '';
    const ok = (async (_u: unknown, init?: RequestInit) => {
      asked = String(init?.body);
      return new Response(JSON.stringify({ result: '0x' + (25_000_000).toString(16).padStart(64, '0') }));
    }) as typeof fetch;
    expect(await arcUsdc('0x' + 'Ab'.repeat(20), true, ok)).toBe(25_000_000n);
    expect(asked).toContain('ab'.repeat(20));
    expect(await arcUsdc('0x' + 'ab'.repeat(20), true, (async () => new Response('no', { status: 500 })) as typeof fetch)).toBeNull();
  });

  it('does not promise nothing was charged when the payment company failed', () => {
    expect(notCompletedText('CANCELED_BY_CUSTOMER')).toMatch(/Nothing was bought/);
    expect(notCompletedText('PAYMENT_PROVIDER_ERROR')).toMatch(/Check with your bank/);
  });
});
