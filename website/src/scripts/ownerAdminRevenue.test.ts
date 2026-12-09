import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('document', { getElementById: () => null, addEventListener: () => undefined });
const { revenueSources } = await import('./ownerAdmin');

describe('revenue sources', () => {
  it('lists every income line and perps, biggest first, without the window in the name', () => {
    const s = revenueSources({
      revenue: {
        income: { status: 'ok', totalUsd: 30, notes: [], lines: [
          { wallet: 'w', chain: 'Solana', stream: 'USDC received', amount: '10 USDC', usd: 10 },
          { wallet: 'w', chain: 'BNB', stream: 'USDC and USDT received (last 7 days)', amount: '20', usd: 20 },
        ] },
        heldNow: { status: 'error', note: '' },
        perps: { status: 'ok', address: '0x1', earnedUsd: 15, unclaimedUsd: 5, claimedUsd: 10 },
        creationFeesEstimate: { status: 'error', note: '' },
      },
    });
    expect(s.map((x) => x.usd)).toEqual([20, 15, 10]);
    expect(s[0]!.name).toBe('USDC and USDT received');
    expect(s[1]!.allTime).toBe(true);
  });
});
