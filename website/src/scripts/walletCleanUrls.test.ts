import { describe, expect, it } from 'vitest';
import { cleanPath, pathHash, routeHash } from './walletRoute';

describe('clean wallet addresses', () => {
  it('maps each path to the page it shows', () => {
    expect(pathHash('/discover')).toBe('#/swings');
    expect(pathHash('/perps/BTC')).toBe('#/perps/BTC');
    expect(pathHash('/pay')).toBe('#/send');
    expect(pathHash('/watchlist/')).toBe('#/favourites');
    expect(pathHash('/giftcard', '?gift=abc')).toBe('#/giftcard/abc');
    expect(pathHash('/giftcard', '?invite=xy')).toBe('#/giftcard/invite/xy');
    expect(pathHash('/wallet')).toBeNull();
    expect(pathHash('/about')).toBeNull();
  });
  it('and back', () => {
    expect(cleanPath('#/swings')).toBe('/discover');
    expect(cleanPath('#/perps/ETH')).toBe('/perps/ETH');
    expect(cleanPath('#/send')).toBe('/pay');
    expect(cleanPath('#/activity')).toBe('/transactions');
    expect(cleanPath('#/swings/solana/So11111111111111111111111111111111111111112')).toBe('/wallet/solana/So11111111111111111111111111111111111111112');
    expect(cleanPath('#/unknown')).toBeNull();
  });
  it('a hash in the address still wins', () => {
    expect(routeHash('/discover', '#/perps')).toBe('#/perps');
    expect(routeHash('/perps/SOL', '')).toBe('#/perps/SOL');
  });
});
