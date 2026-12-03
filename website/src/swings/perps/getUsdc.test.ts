import { describe, expect, it } from 'vitest';
import { checkSwap, ETH_GAS_RESERVE, formatAmount, GET_USDC_SOURCES, maxSellable, parseAmount, quoteBody, registryNames, swapProblem } from './getUsdc';

const ETH = GET_USDC_SOURCES[0]!;
const USDT = GET_USDC_SOURCES[1]!;
const USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const ME = '0x' + '1'.repeat(40);

describe('getUsdc', () => {
  it('reads and writes amounts in the token’s own decimals', () => {
    expect(parseAmount('0.5', 18)).toBe(500_000_000_000_000_000n);
    expect(parseAmount('12.345678', 6)).toBe(12_345_678n);
    expect(parseAmount('1.1234567', 6)).toBeNull();
    expect(parseAmount('0', 6)).toBeNull();
    expect(formatAmount(12_345_678n, 6, 2)).toBe('12.34');
  });

  it('keeps a little ETH back for fees, but not USDT', () => {
    expect(maxSellable(ETH, ETH_GAS_RESERVE * 3n)).toBe(ETH_GAS_RESERVE * 2n);
    expect(maxSellable(ETH, ETH_GAS_RESERVE / 2n)).toBe(0n);
    expect(maxSellable(USDT, 5n)).toBe(5n);
    expect(swapProblem(ETH_GAS_RESERVE, ETH_GAS_RESERVE, ETH)).toMatch(/network fees/);
    expect(swapProblem(6n, 5n, USDT)).toMatch(/more USDT/);
    expect(swapProblem(5n, 5n, USDT)).toBeNull();
  });

  it('asks 0x for USDC to this wallet on the deposit network', () => {
    expect(quoteBody(USDT, USDC, 5n, ME)).toEqual({ chainId: 42161, sellToken: USDT.address, buyToken: USDC.toLowerCase(), sellAmount: '5', taker: ME, slippageBps: 50 });
  });

  it('refuses a swap aimed at any contract but 0x’s AllowanceHolder', () => {
    const json = { buyAmount: '1', minBuyAmount: '1', transaction: { to: '0x' + '9'.repeat(40), data: '0x', value: '0' } };
    expect(() => checkSwap(json, USDT, USDC, 5n, ME)).toThrow(/does not recognise/);
  });

  it('confirms the Settler only when the registry names it', () => {
    const s = '0x' + 'ab'.repeat(20);
    expect(registryNames('0x' + '0'.repeat(24) + 'ab'.repeat(20), s)).toBe(true);
    expect(registryNames('0x' + '0'.repeat(24) + 'cd'.repeat(20), s)).toBe(false);
    expect(registryNames(null, s)).toBe(false);
  });
});
