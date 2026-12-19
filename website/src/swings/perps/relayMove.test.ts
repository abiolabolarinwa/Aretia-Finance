import { describe, expect, it } from 'vitest';
import { checkMove, MOVE_DESTINATION, MOVE_SOURCES, PERPS_DESTINATION, moveState, parseAmount, RELAY_SOLVER, toSix } from './relayMove';

const BNB = MOVE_SOURCES[0]!;
const ME = '0x' + '1'.repeat(40);
const RID = '0x' + 'ab'.repeat(32);
const AMOUNT = parseAmount('10', 18)!;
const pad = (h: string): string => h.replace(/^0x/, '').padStart(64, '0');
const approve = (spender: string, n: bigint): string => '0x095ea7b3' + pad(spender) + pad(n.toString(16));
const transfer = (to: string, n: bigint): string => '0xa9059cbb' + pad(to) + pad(n.toString(16));

// BNB Chain moves land in the perps balance (Relay's Hyperliquid id, 8-decimal perps USDC); the others on Arbitrum (6 decimals).
const quote = (over: { out?: string; min?: string; steps?: unknown[]; recipient?: string; token?: string; arb?: boolean } = {}) => ({
  requestId: RID,
  details: { recipient: over.recipient ?? ME, currencyOut: { currency: over.arb ? { chainId: 42161, address: over.token ?? MOVE_DESTINATION.usdc } : { chainId: PERPS_DESTINATION.chainId, address: over.token ?? PERPS_DESTINATION.usdc }, amount: over.out ?? (over.arb ? '9900000' : '990000000'), minimumAmount: over.min ?? (over.arb ? '9800000' : '980000000') } },
  fees: { execution: { usd: '0.1' } },
  steps: over.steps ?? [
    { kind: 'transaction', items: [{ data: { to: BNB.usdc, data: approve('0x0729e2a4716d9f7dd17858d5d504426d228697f7', AMOUNT), value: '0', chainId: 56, from: ME } }] },
    { kind: 'transaction', items: [{ data: { to: '0x0729e2a4716d9f7dd17858d5d504426d228697f7', data: '0x1234', value: '0', chainId: 56, from: ME } }] },
  ],
});

describe('relayMove', () => {
  it('reads amounts and converts them to USDC’s 6 decimals', () => {
    expect(AMOUNT).toBe(10n * 10n ** 18n);
    expect(toSix(AMOUNT, 18)).toBe(10_000_000n);
    expect(parseAmount('1.2345678', 18)).toBeNull();
  });

  it('accepts an approve of a Relay contract followed by a Relay call', () => {
    const c = checkMove(quote(), BNB, AMOUNT, ME);
    expect(c.steps.map((t) => t.label)).toEqual(['Approve', 'Move']);
    expect(c.minOut).toBe(9_800_000n);
    expect(c.feeUsd).toBeCloseTo(0.1);  // 10 in, 9.9 out
  });

  it('accepts a plain transfer to Relay’s solver', () => {
    const steps = [{ kind: 'transaction', items: [{ data: { to: BNB.usdc, data: transfer(RELAY_SOLVER, AMOUNT), value: '0', chainId: 56 } }] }];
    expect(checkMove(quote({ steps }), BNB, AMOUNT, ME).steps).toHaveLength(1);
  });

  it('refuses anything else', () => {
    const stranger = '0x' + '9'.repeat(40);
    expect(() => checkMove(quote({ recipient: stranger }), BNB, AMOUNT, ME)).toThrow(/different wallet/);
    expect(() => checkMove(quote({ token: stranger }), BNB, AMOUNT, ME)).toThrow(/other than perps USDC/);
    expect(() => checkMove(quote({ min: '900000000' }), BNB, AMOUNT, ME)).toThrow(/Too little/);
    const calls = (to: string, data: string, extra: Record<string, unknown> = {}) => [{ kind: 'transaction', items: [{ data: { to, data, value: '0', chainId: 56, ...extra } }] }];
    expect(() => checkMove(quote({ steps: calls(stranger, '0x') }), BNB, AMOUNT, ME)).toThrow(/does not recognise/);
    expect(() => checkMove(quote({ steps: calls(BNB.usdc, approve(stranger, AMOUNT)) }), BNB, AMOUNT, ME)).toThrow(/approve a contract/);
    expect(() => checkMove(quote({ steps: calls(BNB.usdc, approve('0x0729e2a4716d9f7dd17858d5d504426d228697f7', AMOUNT + 1n)) }), BNB, AMOUNT, ME)).toThrow(/more than you entered/);
    expect(() => checkMove(quote({ steps: calls(BNB.usdc, transfer(stranger, AMOUNT)) }), BNB, AMOUNT, ME)).toThrow(/does not recognise/);
    expect(() => checkMove(quote({ steps: calls('0x0729e2a4716d9f7dd17858d5d504426d228697f7', '0x', { chainId: 1 }) }), BNB, AMOUNT, ME)).toThrow(/other than BNB Chain/);
    expect(() => checkMove(quote({ steps: calls('0x0729e2a4716d9f7dd17858d5d504426d228697f7', '0x', { value: '5' }) }), BNB, AMOUNT, ME)).toThrow(/native coin/);
  });

  it('accepts a checked gas-free USDC authorization on networks that allow it, and refuses one on BNB Chain', () => {
    const ETH = MOVE_SOURCES.find((s) => s.chainId === 1)!;
    const amt = 10_000_000n;
    const sig = (over: Record<string, unknown> = {}) => [{
      kind: 'signature',
      data: {
        sign: { signatureKind: 'eip712', domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: ETH.usdc }, primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: [{ name: 'from', type: 'address' }] }, value: { from: ME, to: '0x0729e2a4716d9f7dd17858d5d504426d228697f7', value: String(amt), ...over } },
        post: { endpoint: '/execute/permits/v2', method: 'POST', body: { kind: 'eip3009', requestId: RID } },
      },
    }];
    const q = (steps: unknown[]) => ({ ...quote({ steps }), details: { recipient: ME, currencyOut: { currency: { chainId: PERPS_DESTINATION.chainId, address: PERPS_DESTINATION.usdc }, amount: '990000000', minimumAmount: '980000000' } } });
    const c = checkMove(q(sig()), ETH, amt, ME);
    expect(c.gasFree).toBe(true);
    expect(c.steps[0]!.kind).toBe('sign');
    expect(() => checkMove(q(sig({ value: String(amt + 1n) })), ETH, amt, ME)).toThrow(/more than you entered/);
    expect(() => checkMove(q(sig({ to: '0x' + '9'.repeat(40) })), ETH, amt, ME)).toThrow(/does not recognise/);
    expect(() => checkMove(quote({ steps: sig() }), BNB, AMOUNT, ME)).toThrow(/signature/);
  });

  it('reads Relay’s status', () => {
    expect(moveState({ status: 'success' })).toBe('done');
    expect(moveState({ status: 'refund' })).toBe('refunded');
    expect(moveState({ status: 'failure' })).toBe('pending');
    expect(moveState({ status: 'failure', refundFailReason: 'x' })).toBe('failed');
    expect(moveState({ status: 'waiting' })).toBe('pending');
  });
});
