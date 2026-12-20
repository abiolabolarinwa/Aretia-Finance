import { describe, expect, it } from 'vitest';
import { findLookalikes, isKnown, sharedEnds } from './lookalike.js';
import { worseBand, type Finding, type KnownAddress, type Subject } from './types.js';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const EVM = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const EVM_CHECKSUMMED = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const f = (severity: Finding['severity'], title = 't'): Finding => ({ id: title + severity, severity, title, detail: 'd' });
const NOW = Date.UTC(2026, 9, 11);

describe('look-alike addresses (address poisoning)', () => {
  const known = (address: string): KnownAddress => ({ address, label: 'Mum', trusted: true, lastUsed: 1 });
  const mine = 'GkXn6PUubyYHHE1h7tVd9bGswwSKoLaGBdBr4eDUdaWa';
  // Same first four and last four characters, different middle: what a poisoner makes.
  const fake = mine.slice(0, 4) + 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ' + mine.slice(-4);

  it('finds an address that starts and ends like a known one but is not it', () => {
    const hits = findLookalikes(fake, [known(mine)]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ prefix: 4, suffix: 4 });
    expect(hits[0]!.known.label).toBe('Mum');
  });
  it('does not flag the known address itself, or two unrelated ones', () => {
    expect(findLookalikes(mine, [known(mine)])).toEqual([]);
    expect(findLookalikes(SOL, [known(mine)])).toEqual([]);
  });
  it('compares EVM addresses without the 0x and without letter case', () => {
    const real = '0x1234567890abcdef1234567890abcdef12345678';
    const fakeEvm = '0x1234' + 'F'.repeat(32) + '5678';
    expect(findLookalikes(fakeEvm, [known(real)])).toHaveLength(1);
    expect(findLookalikes(real.toUpperCase().replace('0X', '0x'), [known(real)])).toEqual([]);
    expect(isKnown(real.toUpperCase().replace('0X', '0x'), [known(real)])).not.toBeNull();
  });
  it('never compares a Solana address with an EVM one', () => {
    expect(findLookalikes('0x' + 'a'.repeat(40), [known(mine)])).toEqual([]);
  });
  it('counts the shared ends exactly', () => {
    expect(sharedEnds('abcXYZdef', 'abcQQQdef')).toEqual({ prefix: 3, suffix: 3 });
    expect(sharedEnds('same', 'same').prefix).toBe(4);
  });
});

