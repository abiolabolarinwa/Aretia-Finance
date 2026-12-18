import { describe, expect, it } from 'vitest';
import { dollarUnits, pickSource } from './walletEvmToSol';

describe('evm to solana buy', () => {
  it('picks the largest USDC on a Relay source network worth at least $2', () => {
    const held = [
      { chain: 'bnb', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', symbol: 'USDC', decimals: 18, value: 2.39 },
      { chain: 'base', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', symbol: 'USDC', decimals: 6, value: 1.5 },
      { chain: 'solana', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6, value: 9 },
      { chain: 'ethereum', address: '0xdac17f958d2ee523a2206206994597c13d831ec7', symbol: 'USDT', decimals: 6, value: 50 },
    ];
    expect(pickSource(held)?.src.chainId).toBe(56);
    expect(pickSource(held.slice(1))).toBeNull();
  });
  it('reads dollars in the source decimals', () => {
    expect(dollarUnits('2.5', 18)).toBe(25n * 10n ** 17n);
    expect(dollarUnits('$2', 6)).toBe(2_000_000n);
    expect(dollarUnits('0', 6)).toBeNull();
    expect(dollarUnits('1.234', 6)).toBeNull();
  });
});

import { heldTokenUsd, sellUnits } from './walletEvmToSol';
describe('one-box sell', () => {
  it('prefers USDC on the token network', () => {
    const held = [
      { chain: 'bnb', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', symbol: 'USDC', decimals: 18, value: 20 },
      { chain: 'base', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', symbol: 'USDC', decimals: 6, value: 3 },
    ];
    expect(pickSource(held, 8453)?.src.chainId).toBe(8453);
    expect(pickSource(held, 1)?.src.chainId).toBe(56);
  });
  it('turns dollars into token units, all of it at Max', () => {
    expect(sellUnits(5, 10, 1000n)).toBe(500n);
    expect(sellUnits(10, 10, 1000n)).toBe(1000n);
    expect(sellUnits(0, 10, 1000n)).toBeNull();
    expect(heldTokenUsd([{ chain: 'ethereum', address: '0xABC', symbol: 'X', decimals: 18, value: 7 }], 1, '0xabc')).toBe(7);
  });
});
