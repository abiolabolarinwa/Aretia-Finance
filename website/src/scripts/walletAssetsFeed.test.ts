import { describe, expect, it } from 'vitest';
import { mergeUsdc } from './walletAssetsFeed';

const usd = (n: number): string => `$${n.toFixed(2)}`;

describe('mergeUsdc', () => {
  it('adds every USDC into one line that says where each part is, largest first', () => {
    const out = mergeUsdc(
      [
        { symbol: 'USDC', name: 'USD Coin', amount: '0.009868', value: 0.01, icon: 'a', where: 'Solana' },
        { symbol: 'SOL', name: 'Solana', amount: '1', value: 100, icon: null, where: 'Solana' },
        { symbol: 'USDC', name: 'Perps account', amount: '6.14', value: 6.14, icon: null, where: 'Perps' },
        { symbol: 'USDC', name: 'USDC on BNB Chain', amount: '2.389', value: 2.39, icon: null, where: 'BNB Chain' },
      ],
      usd,
    );
    expect(out).toHaveLength(2);
    expect(out[0]!.value).toBeCloseTo(8.54);
    expect(out[0]!.name).toBe('Perps $6.14 · BNB Chain $2.39 · Solana $0.01');
    expect(out[0]!.icon).toBe('a');
    expect(out[1]!.symbol).toBe('SOL');
  });
  it('leaves a single USDC line as it is', () => {
    const one = [{ symbol: 'USDC', name: 'USD Coin', amount: '5', value: 5, icon: null, where: 'Solana' }];
    expect(mergeUsdc(one, usd)).toEqual(one);
  });
});
