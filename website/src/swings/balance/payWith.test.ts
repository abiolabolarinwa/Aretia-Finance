import { describe, expect, it } from 'vitest';
import { bestPayWith, richestChain, totalOf, type HeldRow } from './payWith.js';

const rows: HeldRow[] = [
  { chain: 'bnb', address: null, symbol: 'BNB', decimals: 18, value: 3 },
  { chain: 'bnb', address: '0xUSDT', symbol: 'USDT', decimals: 18, value: 2 },
  { chain: 'bnb', address: '0xMEME', symbol: 'MEME', decimals: 18, value: 9 },
  { chain: 'bnb', address: '0xdust', symbol: 'USDC', decimals: 18, value: 0.1 },
  { chain: 'solana', address: 'EPjF', symbol: 'USDC', decimals: 6, value: 40 },
];

describe('pay with your balance', () => {
  it('adds everything up', () => expect(totalOf(rows)).toBeCloseTo(54.1));
  it('prefers a stablecoin, then the native coin, never dust or the token being bought', () => {
    expect(bestPayWith(rows, 'bnb', null)?.symbol).toBe('USDT');
    expect(bestPayWith(rows.filter((r) => r.symbol !== 'USDT'), 'bnb', null)?.symbol).toBe('BNB');
    expect(bestPayWith([rows[2]!], 'bnb', '0xmeme')).toBeNull();
    expect(bestPayWith(rows, 'polygon', null)).toBeNull();
  });
  it('finds where the money is', () => expect(richestChain(rows)).toEqual({ chain: 'solana', value: 40 }));
});

describe('official dollar coins', () => {
  it('knows USDC on each network and USDG on Robinhood Chain, whatever the letter case, and nothing else', async () => {
    const { isOfficialDollar } = await import('./payWith.js');
    expect(isOfficialDollar('bnb', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d')).toBe(true);
    expect(isOfficialDollar('robinhood', '0x5fc5360d0400a0fd4f2af552add042d716f1d168')).toBe(true);
    expect(isOfficialDollar('ethereum', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d')).toBe(false);
    expect(isOfficialDollar('bnb', '0x' + '1'.repeat(40))).toBe(false);
  });
});
