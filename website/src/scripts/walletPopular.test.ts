import { describe, expect, it } from 'vitest';
import { POPULAR, formatPrice } from './walletPopular';

describe('popular tokens', () => {
  it('lists at least 6 tokens, no dollar coins', () => { expect(POPULAR.length).toBeGreaterThanOrEqual(6); expect(POPULAR.some((p) => /^USD[CT]$/.test(p.symbol))).toBe(false); });
  it('formats prices for big and small coins', () => {
    expect(formatPrice(44748)).toBe('$44,748');
    expect(formatPrice(1409.9)).toBe('$1,410');
    expect(formatPrice(59.843)).toBe('$59.84');
    expect(formatPrice(0.060237)).toBe('$0.0602');
  });
});
