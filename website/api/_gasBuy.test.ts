import { describe, expect, it } from 'vitest';
import { buildV3Swap } from '../src/swings/dex/evmV3.js';
import { EVM_V3_DEXES } from '../src/swings/dex/entries.js';
import { BASE_USDC, chargeUnits, checkOrder, handleGasBuy, parseOrder, type Order } from './_gasBuy.js';

const GR = '0x' + 'ab'.repeat(20);
const TOKEN = '0x' + 'cd'.repeat(20);
const FROM = '0x' + '12'.repeat(20);
const NOW = 1_800_000_000;
const entry = EVM_V3_DEXES.find((e) => e.id === 'uniswap-v3-base')!;
const swap = (amountIn: bigint, over: { recipient?: string; tokens?: string[] } = {}): string =>
  buildV3Swap(entry, { tokens: over.tokens ?? [BASE_USDC, TOKEN], fees: [3000], amountIn, minOut: 1n, recipient: over.recipient ?? GR, deadline: NOW + 300 }, NOW).data;
const order = (o: Partial<Order> = {}): Order => ({ from: FROM, amount: 10_000_000n, tokenOut: TOKEN, minOut: 5n, maxFee: 500_000n, deadline: BigInt(NOW + 600), salt: '0x' + '00'.repeat(32), ...o });

describe('gas-free Base buys', () => {
  it('charges the gas in USDC with slack and a margin', () => {
    // 450k gas at 0.01 gwei, ETH $3000: 0.0000045 ETH = $0.0135, x1.2 + $0.02 = $0.0362
    expect(chargeUnits(10_000_000n, 3000)).toBe(36_200n);
  });
  it('accepts a swap of exactly the order less the fee, paying the gas router', () => {
    expect(checkOrder(order(), 40_000n, swap(9_960_000n), GR, NOW)).toBeNull();
  });
  it('refuses a swap that pays someone else, sells the wrong token, or spends a different amount', () => {
    expect(checkOrder(order(), 40_000n, swap(9_960_000n, { recipient: FROM }), GR, NOW)).toMatch(/gas router/);
    expect(checkOrder(order(), 40_000n, swap(9_960_000n, { tokens: [TOKEN, BASE_USDC] }), GR, NOW)).toMatch(/sell USDC/);
    expect(checkOrder(order(), 40_000n, swap(9_000_000n), GR, NOW)).toMatch(/less the gas charge/);
  });
  it('refuses a fee above what was signed, an expired order and a huge one', () => {
    expect(checkOrder(order({ maxFee: 10_000n }), 40_000n, swap(9_960_000n), GR, NOW)).toMatch(/above what was signed/);
    expect(checkOrder(order({ deadline: BigInt(NOW - 1) }), 40_000n, swap(9_960_000n), GR, NOW)).toMatch(/expired/);
    expect(checkOrder(order({ amount: 2_000_000_000n }), 40_000n, swap(1_999_960_000n), GR, NOW)).toMatch(/between/);
  });
  it('reads an order from JSON and refuses a malformed one', () => {
    expect(parseOrder({ from: FROM, amount: '10', tokenOut: TOKEN, minOut: '1', maxFee: '1', deadline: '2', salt: '0x' + '00'.repeat(32) })?.amount).toBe(10n);
    expect(parseOrder({ from: FROM, amount: -1 })).toBeNull();
  });
  it('is off until the relayer key and the gas router are set', async () => {
    const out = await handleGasBuy({ method: 'POST', origin: 'https://aretiafinance.com', ip: '1', body: { op: 'terms' }, env: {}, fetchImpl: fetch, now: Date.now() });
    expect(out.status).toBe(503);
  });
});
