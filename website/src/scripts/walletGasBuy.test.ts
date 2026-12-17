import { describe, expect, it } from 'vitest';
import { buildV3Swap, inspectV3Swap } from '../swings/dex/evmV3.js';
import { EVM_V3_DEXES } from '../swings/dex/entries.js';
import { BASE_USDC, gasFreeSwap, planGasBuy, type GasTerms } from './walletGasBuy';

const TOKEN = '0x' + 'cd'.repeat(20);
const ME = '0x' + '12'.repeat(20);
const NOW = 1_800_000_000;
const entry = EVM_V3_DEXES.find((e) => e.id === 'uniswap-v3-base')!;
const terms: GasTerms = { chainId: 8453, usdc: BASE_USDC, swapRouter: entry.router!, gasRouter: '0x' + 'ab'.repeat(20), relayer: '0x' + 'ee'.repeat(20), fee: '40000' };
const quoted = buildV3Swap(entry, { tokens: [BASE_USDC, TOKEN], fees: [3000], amountIn: 10_000_000n, minOut: 1_000_000n, recipient: ME, deadline: NOW + 300 }, NOW);

describe('buying on Base without ETH', () => {
  it('finds the USDC swap in the prepared payload, and only that', () => {
    expect(gasFreeSwap({ plan: { to: quoted.to, data: quoted.data } }, TOKEN)?.amountIn).toBe(10_000_000n);
    expect(gasFreeSwap({ plan: { to: quoted.to, data: quoted.data } }, '0x' + '99'.repeat(20))).toBeNull();
    expect(gasFreeSwap({ to: '0x' + '11'.repeat(20), data: quoted.data }, TOKEN)).toBeNull();
  });
  it('spends the amount less the gas fee, pays the gas router, and scales the minimum down by the same share', () => {
    const swap = gasFreeSwap(quoted, TOKEN)!;
    const plan = planGasBuy(swap, 10_000_000n, ME, terms, NOW, ('0x' + '00'.repeat(32)) as `0x${string}`)!;
    const sent = inspectV3Swap(plan.swapData)!;
    expect(sent.amountIn).toBe(9_960_000n);
    expect(sent.recipient.toLowerCase()).toBe(terms.gasRouter);
    expect(plan.order.minOut).toBe(996_000n);
    expect(plan.order.maxFee).toBe(60_000n);
    expect(Number(plan.order.deadline) - NOW).toBe(600);
  });
  it('refuses an amount the fee would swallow', () => {
    expect(planGasBuy(gasFreeSwap(quoted, TOKEN)!, 40_000n, ME, terms, NOW, ('0x' + '00'.repeat(32)) as `0x${string}`)).toBeNull();
  });
});
