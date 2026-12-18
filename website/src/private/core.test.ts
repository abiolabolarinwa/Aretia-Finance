import { describe, expect, it } from 'vitest';
import { checkEntry, entryBreakdown, isPrivateChain, isZkAddress, PRIVATE_FEE_WALLET, privateModeEnabled } from './core';

describe('entryBreakdown', () => {
  it('takes 5% for Aretia, then Railgun 0.25% of the rest', () => {
    const b = entryBreakdown(1_000_000_000n); // 1,000 USDC (6 decimals)
    expect(b.aretiaFee).toBe(50_000_000n);
    expect(b.shielded).toBe(950_000_000n);
    expect(b.railgunFee).toBe(2_375_000n);
    expect(b.received).toBe(947_625_000n);
    expect(b.aretiaFee + b.railgunFee + b.received).toBe(b.amount);
  });
  it('rounds the fees up so they are never short', () => {
    const b = entryBreakdown(1n);
    expect(b.aretiaFee).toBe(1n);
    expect(b.received).toBe(0n);
  });
  it('is all zero for nothing', () => expect(entryBreakdown(0n).received).toBe(0n));
});

describe('checks', () => {
  it('explains amounts it refuses', () => {
    expect(checkEntry(0n, 10n)).toMatch(/Enter an amount/);
    expect(checkEntry(11n, 10n)).toMatch(/More than/);
    expect(checkEntry(2n, 10n)).toMatch(/too small/);
    expect(checkEntry(1_000_000n, 1_000_000n)).toBeNull();
  });
  it('knows its networks and the fee wallet', () => {
    expect(isPrivateChain('polygon')).toBe(true);
    expect(isPrivateChain('base')).toBe(false);
    expect(isPrivateChain('bnb')).toBe(false);
    expect(PRIVATE_FEE_WALLET).toBe('0xeb8725e16e504036c2166aa47804d88ecc4d0945');
  });
  it('is off unless switched on', () => {
    expect(privateModeEnabled(undefined)).toBe(false);
    expect(privateModeEnabled('1')).toBe(true);
  });
  it('tells a private address from a public one', () => {
    expect(isZkAddress('0x' + 'a'.repeat(40))).toBe(false);
    expect(isZkAddress('0zk1' + 'q'.repeat(120))).toBe(true);
  });
});
