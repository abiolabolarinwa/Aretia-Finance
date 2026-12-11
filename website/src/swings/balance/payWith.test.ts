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
