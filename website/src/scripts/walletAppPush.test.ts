import { describe, expect, it } from 'vitest';
import { safeAlertPath, tokenFromAlertPath } from './walletAppPush';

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

describe('the token an alert links to', () => {
  it('reads the wallet token page and the public token page', () => {
    const a = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    expect(tokenFromAlertPath(`/wallet/solana/${a}`)).toEqual({ chain: 'solana', address: a });
    expect(tokenFromAlertPath(`/token#/solana/${a}`)).toEqual({ chain: 'solana', address: a });
  });
  it('is null for a list page or nothing', () => {
    expect(tokenFromAlertPath('/wallet#/favourites')).toBeNull();
    expect(tokenFromAlertPath(null)).toBeNull();
  });
});
