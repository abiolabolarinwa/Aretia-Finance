import { describe, expect, it } from 'vitest';
import { safeAlertPath } from './walletAppPush';

describe('opening a tapped phone notification', () => {
  it('opens only a path on this site', () => {
    expect(safeAlertPath('/wallet/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')).toBe('/wallet/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(safeAlertPath('/wallet#/favourites')).toBe('/wallet#/favourites');
    expect(safeAlertPath('https://evil.example/x')).toBeNull();
    expect(safeAlertPath('//evil.example')).toBeNull();
    expect(safeAlertPath('javascript:alert(1)')).toBeNull();
    expect(safeAlertPath(undefined)).toBeNull();
  });
});
