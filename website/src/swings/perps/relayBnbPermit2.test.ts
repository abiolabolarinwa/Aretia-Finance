import { describe, expect, it } from 'vitest';
import { checkMove, PERMIT2 } from './relayMove';
import { MOVE_SOURCES } from './cctpSources';

const ME = '0x1111111111111111111111111111111111111111';
const USDC = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
const BNB = { ...MOVE_SOURCES.find((s) => s.chainId === 56)!, permit: true };
const AMT = 8n * 10n ** 18n;
const quote = (o: { spender?: string; amount?: string; target?: string; approveTo?: string } = {}) => ({
  requestId: '0x' + 'ab'.repeat(32),
  steps: [
    { id: 'approve', kind: 'transaction', items: [{ data: { from: ME, to: USDC, data: '0x095ea7b3' + (o.approveTo ?? PERMIT2).slice(2).padStart(64, '0') + 'f'.repeat(64), value: '0', chainId: 56 } }] },
    { id: 'authorize1', kind: 'signature', items: [{ data: {
      sign: { signatureKind: 'eip712', domain: { name: 'Permit2', chainId: 56, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
        types: { PermitBatchWitnessTransferFrom: [{ name: 'permitted', type: 'TokenPermissions[]' }], TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }] },
        value: { permitted: [{ token: USDC, amount: o.amount ?? AMT.toString() }], nonce: '1', deadline: 1797659855, spender: o.spender ?? '0x5567954cd026cebfe486062cb75848e0f1c12e58',
          witness: { relayer: '0xf70da97812cb96acdf810712aa562db8dfa3dbef', msgValue: '0', call3Values: [{ target: o.target ?? '0x0729e2a4716d9f7dd17858d5d504426d228697f7', allowFailure: false, value: 0, callData: '0x' }] } },
        primaryType: 'PermitBatchWitnessTransferFrom' },
      post: { endpoint: '/execute/permits', method: 'POST', body: { kind: 'permit2', requestId: '0x' + 'ab'.repeat(32), api: 'swap' } },
    } }] },
  ],
  details: { recipient: ME, currencyOut: { currency: { chainId: 1337, address: '0x00000000000000000000000000000000' }, amount: '796138300', minimumAmount: '796138300' } },
});

describe('BNB Chain moves by Permit2', () => {
  it('accepts the one-time Permit2 approval and a Permit2 signature for Relay', () => {
    const q = checkMove(quote(), BNB, AMT, ME);
    expect(q.steps.map((s) => s.kind)).toEqual(['tx', 'sign']);
  });
  it('refuses another spender, call target, a larger amount, or approving anything else without limit', () => {
    expect(() => checkMove(quote({ spender: '0x2222222222222222222222222222222222222222' }), BNB, AMT, ME)).toThrow(/does not recognise/);
    expect(() => checkMove(quote({ target: '0x2222222222222222222222222222222222222222' }), BNB, AMT, ME)).toThrow(/does not recognise/);
    expect(() => checkMove(quote({ amount: (AMT + 1n).toString() }), BNB, AMT, ME)).toThrow(/more than you entered/);
    expect(() => checkMove(quote({ approveTo: '0x5567954cd026cebfe486062cb75848e0f1c12e58' }), BNB, AMT, ME)).toThrow(/more than you entered/);
  });
});
