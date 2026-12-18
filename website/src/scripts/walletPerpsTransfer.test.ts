import { describe, expect, it } from 'vitest';
import { routeOf } from './walletPerpsTransfer';

describe('Transfer: the route between Wallet, Perps and Spot', () => {
  it('is instant and free between Perps and Spot', () => {
    expect(routeOf('perps', 'spot').kind).toBe('instant');
    expect(routeOf('spot', 'perps').kind).toBe('instant');
  });
  it('deposits from the wallet and withdraws to it', () => {
    expect(routeOf('wallet', 'perps').kind).toBe('deposit');
    expect(routeOf('perps', 'wallet').kind).toBe('withdraw');
  });
  it('has no direct route between Wallet and Spot, or to the same place', () => {
    expect(routeOf('wallet', 'spot').kind).toBe('none');
    expect(routeOf('spot', 'wallet').kind).toBe('none');
    expect(routeOf('perps', 'perps').kind).toBe('none');
  });
});
