import { describe, expect, it } from 'vitest';
import { BRIDGE, balanceOfData, depositProblem, fromUnits, toUnits, transferData, walletUsdc, withdrawProblem } from './bridge';

describe('Hyperliquid bridge helpers', () => {
  it('reads typed USDC amounts in 6-decimal units, and back', () => {
    expect(toUnits('12.5')).toBe(12_500_000n);
    expect(toUnits('1,000')).toBe(1_000_000_000n);
    expect(toUnits('0.000001')).toBe(1n);
    expect(toUnits('0.0000001')).toBeNull();
    expect(toUnits('0')).toBeNull();
    expect(toUnits('abc')).toBeNull();
    expect(fromUnits(12_500_000n)).toBe('12.5');
    expect(fromUnits(5_000_000n)).toBe('5');
  });

  it('builds the ERC-20 transfer and balanceOf calls', () => {
    expect(transferData(BRIDGE.mainnet.bridge, 5_000_000n)).toBe(
      '0xa9059cbb0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df700000000000000000000000000000000000000000000000000000000004c4b40',
    );
    expect(balanceOfData('0x0000000000000000000000000000000000000001')).toBe('0x70a082310000000000000000000000000000000000000000000000000000000000000001');
    expect(() => transferData('nope', 1n)).toThrow();
  });

  it('never lets a deposit under 5 USDC or above the wallet balance through', () => {
    expect(depositProblem(toUnits('4.99'), 100_000_000n)).toMatch(/smallest deposit is 5 USDC/);
    expect(depositProblem(toUnits('5'), 100_000_000n)).toBeNull();
    expect(depositProblem(toUnits('101'), 100_000_000n)).toMatch(/more USDC than this wallet holds/);
    expect(depositProblem(null, 1n)).toMatch(/Enter an amount/);
  });

  it('keeps withdrawals above the fee and within what can be withdrawn', () => {
    expect(withdrawProblem(toUnits('1'), 50)).toMatch(/more than the \$1/);
    expect(withdrawProblem(toUnits('20'), 50)).toBeNull();
    expect(withdrawProblem(toUnits('60'), 50)).toMatch(/more than your Hyperliquid account/);
  });

  it('reads the wallet USDC from a public node, or null when it cannot', async () => {
    const ok = (async () => new Response(JSON.stringify({ result: '0x4c4b40' }))) as unknown as typeof fetch;
    expect(await walletUsdc(BRIDGE.mainnet, '0x0000000000000000000000000000000000000001', ok)).toBe(5_000_000n);
    const bad = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    expect(await walletUsdc(BRIDGE.mainnet, '0x0000000000000000000000000000000000000001', bad)).toBeNull();
  });
});
