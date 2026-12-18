import { describe, expect, it } from 'vitest';
import { allSources, splitBuy, dollarUnits, pickSource } from './walletEvmToSol';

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

describe('spending USDC spread over several networks', () => {
  const held = [
    { chain: 'arbitrum', address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', symbol: 'USDC', decimals: 6, value: 8.23 },
    { chain: 'bnb', address: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', symbol: 'USDC', decimals: 18, value: 2.39 },
    { chain: 'base', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', symbol: 'USDC', decimals: 6, value: 0.5 },
  ];
  it('lists every network worth $2, the token\'s own first, then largest', () => {
    expect(allSources(held, 0).map((x) => x.src.chainId)).toEqual([42161, 56]);
    expect(allSources(held, 56).map((x) => x.src.chainId)).toEqual([56, 42161]);
  });
  it('splits the whole balance over the networks', () => {
    const p = splitBuy(10.62, allSources(held, 0));
    expect(p.map((x) => [x.src.chainId, x.usd])).toEqual([[42161, 8.23], [56, 2.39]]);
  });
  it('uses one network when it is enough', () => {
    expect(splitBuy(5, allSources(held, 0)).map((x) => [x.src.chainId, x.usd])).toEqual([[42161, 5]]);
  });
  it('never makes a piece under $2', () => {
    const p = splitBuy(9, allSources(held, 0));
    expect(p.every((x) => x.usd >= 2)).toBe(true);
    expect(p.reduce((t, x) => t + x.usd, 0)).toBeCloseTo(8.23, 2);
  });
});
