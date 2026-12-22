import { describe, expect, it } from 'vitest';
import { secondsLabel, sellUnits, tokenAmount } from './walletEvmToSol.js';

describe('trade box labels', () => {
  it('shows tenths under ten seconds, then whole seconds', () => {
    expect(secondsLabel(3420)).toBe('3.4s');
    expect(secondsLabel(12_600)).toBe('13s');
    expect(secondsLabel(-5)).toBe('0.0s');
  });
  it('keeps token amounts short', () => {
    expect(tokenAmount('14.90241')).toBe('14.9024');
    expect(tokenAmount('2500000')).toBe('2.50M');
    expect(tokenAmount('0.00001236')).toBe('0.00001236');
  });
  it('sells all of it at the full value', () => {
    expect(sellUnits(10, 10, 1000n)).toBe(1000n);
    expect(sellUnits(5, 10, 1000n)).toBe(500n);
  });
});
