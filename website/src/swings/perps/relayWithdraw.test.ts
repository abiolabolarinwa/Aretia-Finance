import { describe, expect, it } from 'vitest';
import { checkWithdraw } from './relayMove';

const ME = '0x1111111111111111111111111111111111111111';
const RID = '0x' + 'ab'.repeat(32);
const quote = (over: { wallet?: string; amount?: string; nonce?: number; recipient?: string; out?: string } = {}) => ({
  steps: [
    {
      id: 'authorize', kind: 'signature', requestId: RID,
      items: [{ data: {
        sign: { signatureKind: 'eip712', domain: { name: 'RelayNonceMapping', version: '2', chainId: 1, verifyingContract: '0x0000000000000000000000000000000000000000' },
          types: { NonceMapping: [{ name: 'chainId', type: 'string' }, { name: 'wallet', type: 'address' }, { name: 'depositor', type: 'address' }, { name: 'id', type: 'bytes32' }, { name: 'nonce', type: 'uint256' }] },
          value: { chainId: 'hyperliquid', wallet: over.wallet ?? ME, depositor: ME, id: RID, nonce: 17 }, primaryType: 'NonceMapping' },
        post: { endpoint: '/authorize', method: 'POST', body: { type: 'nonce-mapping', walletChainId: 1337, wallet: ME, nonce: 17, id: RID, depositor: ME, signatureChainId: 1 } },
      } }],
    },
    {
      id: 'deposit', kind: 'transaction', requestId: RID,
      items: [{ data: { action: { type: 'sendAsset', parameters: { hyperliquidChain: 'Mainnet', destination: '0x66cf0aace1b4e562593bec10ec7868fba9932224', sourceDex: '', destinationDex: '', token: 'USDC:0x6d1e7cde53ba9467b783cb7c530ce054', amount: over.amount ?? '8.000000', fromSubAccount: '', nonce: over.nonce ?? 17 } }, nonce: 17 } }],
    },
  ],
  details: { recipient: over.recipient ?? ME, currencyOut: { currency: { chainId: 42161, address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }, amount: over.out ?? '7996522', minimumAmount: over.out ?? '7996522' } },
});

describe('checkWithdraw', () => {
  it('accepts Relay’s two-signature withdrawal to this wallet', () => {
    const w = checkWithdraw(quote(), 8_000_000n, ME);
    expect(w.requestId).toBe(RID);
    expect(w.send).toEqual({ destination: '0x66cf0aace1b4e562593bec10ec7868fba9932224', token: 'USDC:0x6d1e7cde53ba9467b783cb7c530ce054', amount: '8.000000', nonce: 17 });
    expect(w.expectedOut).toBe(7_996_522n);
    expect(w.typed.types.EIP712Domain).toBeDefined();
  });
  it('refuses another recipient, another wallet, another amount, mismatched nonces and big losses', () => {
    expect(() => checkWithdraw(quote({ recipient: '0x2222222222222222222222222222222222222222' }), 8_000_000n, ME)).toThrow(/different wallet/);
    expect(() => checkWithdraw(quote({ wallet: '0x2222222222222222222222222222222222222222' }), 8_000_000n, ME)).toThrow(/different wallet/);
    expect(() => checkWithdraw(quote({ amount: '9.000000' }), 8_000_000n, ME)).toThrow(/different amount/);
    expect(() => checkWithdraw(quote({ nonce: 18 }), 8_000_000n, ME)).toThrow(/do not match/);
    expect(() => checkWithdraw(quote({ out: '5000000' }), 8_000_000n, ME)).toThrow(/Too little/);
  });
});
