import { describe, expect, it } from 'vitest';
import { faceLevel } from './walletMoodFace';

describe('the balance face', () => {
  it('follows how far the value moved in the last day', () => {
    expect(faceLevel(12)).toBe('thrilled');
    expect(faceLevel(1)).toBe('happy');
    expect(faceLevel(0.2)).toBe('calm');
    expect(faceLevel(null)).toBe('calm');
    expect(faceLevel(-1)).toBe('worried');
    expect(faceLevel(-8)).toBe('shocked');
  });
});
