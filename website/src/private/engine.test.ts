import { describe, expect, it } from 'vitest';
import { keysFromSignature } from './engine';

describe('keysFromSignature', () => {
  const sig = '0x' + 'ab'.repeat(65);
  it('gives the same 12-word phrase and storage key for the same signature', () => {
    const a = keysFromSignature(sig);
    expect(a).toEqual(keysFromSignature(sig));
    expect(a.mnemonic.split(' ')).toHaveLength(12);
    expect(a.encryptionKey).toMatch(/^[0-9a-f]{64}$/);
  });
  it('gives a different wallet for a different signature', () => {
    expect(keysFromSignature('0x' + 'cd'.repeat(65)).mnemonic).not.toBe(keysFromSignature(sig).mnemonic);
  });
  it('never changes (a change would strand every private balance)', () => {
    expect(keysFromSignature(sig).mnemonic).toBe('bag kidney cluster food desk capable rail dice fish column street sure');
  });
});
