import { describe, expect, it } from 'vitest';
import type { HeldRow } from '../swings/balance/payWith';
import { MOVE_SOURCES } from '../swings/perps/relayMove';
import { coinDollars, coinToLeave, dollarUnits, gasNeed, moneyFor, nothingToSpend, secondLook, SOLANA, splitBuy } from './walletOneBalance';

const usdc = (chain: string, id: number, value: number): HeldRow => ({ chain, address: id === 42161 ? '0xaf88d065e77c8cc2239327c5edb3a432268e5831' : MOVE_SOURCES.find((m) => m.chainId === id)!.usdc, symbol: 'USDC', decimals: 6, value });
const sol = (value: number): HeldRow => ({ chain: 'solana', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6, value });
const none = { ready: false, want: 1n, approved: false };
const ok = { ready: true, want: 1n, approved: false };
const held = [usdc('base', 8453, 30), usdc('bnb', 56, 20), sol(40), usdc('arbitrum', 42161, 10), usdc('polygon', 137, 1)];

describe('moneyFor', () => {
  it('counts every network together, and leaves out dust and other coins', () => {
    const m = moneyFor([...held, { chain: 'base', address: '0xdead', symbol: 'X', decimals: 18, value: 500 }], 1);
    expect(m.map((x) => x.name)).toEqual(['Solana', 'Base', 'BNB Chain', 'Arbitrum']);
    expect(m.reduce((t, x) => t + x.usd, 0)).toBe(100);
  });
  it('spends money already on the token’s network first', () => {
    expect(moneyFor(held, 8453, { home: ok })[0]!.name).toBe('Base');
    expect(moneyFor(held, SOLANA)[0]!.name).toBe('Solana');
  });
  it('goes by way of Arbitrum, last, when the token’s network has no coin to pay with', () => {
    const m = moneyFor(held, 8453, { home: none });
    expect(m.at(-1)).toMatchObject({ name: 'Base', via: true });
    expect(m.filter((x) => x.via)).toHaveLength(1);
  });
  it('marks BNB Chain as needing coin, and keeps that much back elsewhere', () => {
    const m = moneyFor(held, 8453, { home: ok, bnb: none });
    expect(m.find((x) => x.name === 'BNB Chain')!.needsCoin).toBe(true);
    expect(m.find((x) => x.name === 'Base')!.usd).toBe(29.5);
    expect(moneyFor(held, 8453, { bnb: { ...none, approved: true } }).some((x) => x.needsCoin)).toBe(false);
  });
});

describe('splitBuy', () => {
  it('uses one network when it is enough, several when not, never a part under $2', () => {
    const m = [{ n: 'a', usd: 30 }, { n: 'b', usd: 20 }];
    expect(splitBuy(25, m)).toEqual([{ n: 'a', usd: 25 }]);
    expect(splitBuy(45, m)).toEqual([{ n: 'a', usd: 30 }, { n: 'b', usd: 15 }]);
    expect(splitBuy(31, m)).toEqual([{ n: 'a', usd: 29 }, { n: 'b', usd: 2 }]);
  });
  it('leaves out what cannot be placed', () => {
    expect(splitBuy(4.5, [{ usd: 3 }, { usd: 1.9 }])).toEqual([{ usd: 3 }]);
  });
});

describe('coin for network fees', () => {
  it('knows when there is enough', () => {
    expect(gasNeed(450_000n, 1n)).toEqual({ ready: true, want: 900_000n });
    expect(gasNeed(449_999n, 1n).ready).toBe(false);
  });
  it('buys the least that covers it, within reason', () => {
    expect(coinDollars(10n, 20n, 0.5, 5)).toBe(0.5);
    expect(coinDollars(40n, 20n, 0.5, 5)).toBeCloseTo(1.1);
    expect(coinDollars(4000n, 20n, 0.5, 5)).toBeNull();
  });
});

it('leaves a small amount of coin with a buy, never a large share', () => {
  expect([coinToLeave(8453, 2), coinToLeave(8453, 3), coinToLeave(8453, 50), coinToLeave(1, 9), coinToLeave(1, 50)]).toEqual([0, 0.25, 0.5, 0, 2]);
});

describe('BNB Chain with no BNB, for a token on BNB Chain', () => {
  it('goes by way of Arbitrum, with the approval only when it is still missing', () => {
    const m = (approved: boolean) => moneyFor([usdc('bnb', 56, 20)], 56, { home: { ...none, approved }, bnb: { ...none, approved } })[0];
    expect(m(true)).toMatchObject({ via: true });
    expect(m(true)!.needsCoin).toBeUndefined();
    expect(m(false)).toMatchObject({ via: true, needsCoin: true });
  });
});

describe('secondLook', () => {
  const t = { usd: 50, costUsd: 0.3, risk: null };
  it('stays out of the way of an ordinary trade', () => expect(secondLook(t)).toBeNull());
  it('stops for risk, a large loss and a large amount', () => {
    expect(secondLook({ ...t, risk: 'Risky.' })).toBe('Risky.');
    expect(secondLook({ ...t, costUsd: 4 })).toMatch(/loses/);
    expect(secondLook({ ...t, usd: 1500 })).toMatch(/large/);
  });
});

it('reads dollars in the coin’s decimals', () => {
  expect(dollarUnits('$1,000.50', 6)).toBe(1_000_500_000n);
  expect(dollarUnits('0', 6)).toBeNull();
});

it('reads Polygon from an address that still answers (polygon-rpc.com was shut off in 2026-12)', () => {
  expect(MOVE_SOURCES.find((m) => m.chainId === 137)!.rpc).toBe('https://polygon-bor-rpc.publicnode.com');
});

describe('nothing to spend yet', () => {
  const say = (held: HeldRow[] | null, wallet = true): string => nothingToSpend(held, 'DYPE', wallet, 'an Ethereum');
  it('asks for USDC on any network, never on the token’s own', () => {
    expect(say([sol(0.01)])).toBe('You have $0.01. Add USDC on any network to buy DYPE. You need no other coin.');
    expect(say([])).toBe('Add USDC on any network to buy DYPE. You need no other coin.');
  });
  it('says when it is still reading, when the money is in other coins, and when a wallet is missing', () => {
    expect(say(null)).toMatch(/Reading/);
    expect(say([{ chain: 'solana', address: null, symbol: 'SOL', decimals: 9, value: 30 }])).toMatch(/30.00 is in other coins/);
    expect(say([sol(50)], false)).toMatch(/Connect an Ethereum wallet/);
  });
});

import { moneyFor as moneyFor2 } from './walletOneBalance.js';
describe('the network coin pays on its own network', () => {
  it('adds ETH, less what is kept for fees, after the dollars', () => {
    const held = [{ chain: 'ethereum', address: null, symbol: 'ETH', decimals: 18, value: 20 }];
    const m = moneyFor2(held, 1);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ native: true, usd: 17, of: 20 });
    expect(moneyFor2(held, 56)).toHaveLength(0);
    expect(moneyFor2([{ chain: 'bnb', address: null, symbol: 'BNB', decimals: 18, value: 2.1 }], 56)).toHaveLength(0);
  });
});
