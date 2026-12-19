import { describe, expect, it } from 'vitest';
import { readU32, readU64, withU64 } from './sponsor';

// Instruction data from a decompiled Jupiter transaction is a plain Uint8Array in the browser (no Buffer methods): the gas-free
// rebuild crashed with "readUInt32LE is not a function" (2026-12-19).
describe('sponsor byte helpers', () => {
  it('read little-endian numbers from a plain Uint8Array, also at an offset into a larger buffer', () => {
    const big = new Uint8Array([9, 9, 2, 0x40, 0x0d, 0x03, 0x00, 1, 0, 0, 0, 0, 0, 0, 0]);
    const d = big.subarray(2);
    expect(d instanceof Uint8Array && !('readUInt32LE' in d)).toBe(true);
    expect(readU32(d, 1)).toBe(200_000);
    expect(readU64(d, 5)).toBe(1n);
  });
  it('write a u64 into a copy, leaving the original as it was', () => {
    const src = new Uint8Array([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    const out = withU64(src, 1, 5_000n);
    expect(readU64(out, 1)).toBe(5_000n);
    expect(out[0]).toBe(3);
    expect(readU64(src, 1)).toBe(0n);
    expect(withU64(12, 4, 7n).length).toBe(12);
  });
});
