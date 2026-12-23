import { describe, expect, it } from 'vitest';
import { heldTokenUsd, sellUnits } from './walletEvmToSol';

// Which money pays, and how, is tested in walletOneBalance.test.ts.
describe('one-box sell', () => {
  it('turns dollars into token units, all of it at Max', () => {
    expect(sellUnits(5, 10, 1000n)).toBe(500n);
    expect(sellUnits(10, 10, 1000n)).toBe(1000n);
    expect(sellUnits(0, 10, 1000n)).toBeNull();
    expect(heldTokenUsd([{ chain: 'ethereum', address: '0xABC', symbol: 'X', decimals: 18, value: 7 }], 1, '0xabc')).toBe(7);
  });
});

describe('withCommas', () => {
  it('groups thousands as typed and leaves decimals alone', async () => {
    const { withCommas } = await import('./walletEvmToSol');
    expect(withCommas('669966659')).toBe('669,966,659');
    expect(withCommas('1234.5678')).toBe('1,234.5678');
    expect(withCommas('12.')).toBe('12.');
    expect(withCommas('')).toBe('');
  });
});
