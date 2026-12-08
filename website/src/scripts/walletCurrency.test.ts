import { describe, expect, it } from 'vitest';
import { formatFiat, parseUsd } from './walletCurrency';

describe('the balance currency', () => {
  it('reads shown dollar amounts', () => {
    expect(parseUsd('$1,234.56')).toBe(1234.56);
    expect(parseUsd('$1.2K')).toBe(1200);
    expect(parseUsd('$0.00')).toBe(0);
    expect(parseUsd('—')).toBeNull();
  });
  it('converts with a rate, keeps US dollars without one', () => {
    expect(formatFiat(10, 'EUR', { EUR: 0.9 })).toContain('9.00');
    expect(formatFiat(10, 'EUR', null)).toBeNull();
    expect(formatFiat(10, 'USD', null)).toContain('10.00');
    expect(formatFiat(2000, 'NGN', { NGN: 1500 })).toContain('3,000,000');
  });
});
