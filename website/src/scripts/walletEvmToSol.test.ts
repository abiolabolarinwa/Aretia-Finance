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
