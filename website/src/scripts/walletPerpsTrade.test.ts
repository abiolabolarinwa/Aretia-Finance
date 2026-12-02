import { describe, expect, it } from 'vitest';
import { ExchangeClient } from '@nktkas/hyperliquid';
import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, toHex } from 'viem';
import { describeStatuses, eip1193Signer } from './walletPerpsTrade';
import { buildOrders } from '../swings/perps/trade';

// A throwaway key for tests only, made from a fixed phrase (no key is written in the repository); it holds nothing on any network.
const KEY = keccak256(toHex('aretia perps signing test'));
const account = privateKeyToAccount(KEY);

/** A wallet as a browser exposes one (EIP-1193), backed by the same key: eth_signTypedData_v4 and eth_chainId. */
const provider = {
  async request({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> {
    if (method === 'eth_chainId') return '0x66eee';
    if (method !== 'eth_signTypedData_v4') throw new Error(method);
    const data = JSON.parse(String(params![1])) as { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> };
    const types = Object.fromEntries(Object.entries(data.types).filter(([k]) => k !== 'EIP712Domain'));
    const sign = account.signTypedData as unknown as (p: Record<string, unknown>) => Promise<string>;
    return sign({ domain: data.domain, types, primaryType: data.primaryType, message: data.message });
  },
};

/** A transport that keeps what would have been sent and answers like Hyperliquid. */
function capture() {
  const sent: Record<string, unknown>[] = [];
  return {
    sent,
    transport: {
      isTestnet: true,
      async request(_endpoint: string, payload: unknown): Promise<unknown> {
        sent.push(payload as Record<string, unknown>);
        const action = (payload as { action: { type: string } }).action;
        if (action.type === 'order') return { status: 'ok', response: { type: 'order', data: { statuses: [{ resting: { oid: 1 } }] } } };
        return { status: 'ok', response: { type: 'default' } };
      },
    },
  };
}

describe('signing through the person own wallet', () => {
  it('gives exactly the signature the key itself gives, for the builder fee and the agent approvals', async () => {
    const a = capture();
    const b = capture();
    const nonce = 1_796_000_000_000;
    const direct = new ExchangeClient({ transport: a.transport as never, wallet: account, signatureChainId: '0x66eee', nonceManager: () => nonce });
    const viaWallet = new ExchangeClient({ transport: b.transport as never, wallet: eip1193Signer(provider, account.address), signatureChainId: '0x66eee', nonceManager: () => nonce });
    const builder = '0x1111111111111111111111111111111111111111';
    await direct.approveBuilderFee({ builder, maxFeeRate: '0.08%' });
    await viaWallet.approveBuilderFee({ builder, maxFeeRate: '0.08%' });
    await direct.approveAgent({ agentAddress: '0x2222222222222222222222222222222222222222', agentName: 'Aretia' });
    await viaWallet.approveAgent({ agentAddress: '0x2222222222222222222222222222222222222222', agentName: 'Aretia' });
    expect(b.sent).toHaveLength(2);
    expect(b.sent[0]!.signature).toEqual(a.sent[0]!.signature);
    expect(b.sent[1]!.signature).toEqual(a.sent[1]!.signature);
    expect((b.sent[0]!.action as { maxFeeRate: string }).maxFeeRate).toBe('0.08%');
  });

  it('sends orders in a shape Hyperliquid takes, with the builder fee attached', async () => {
    const c = capture();
    const agent = new ExchangeClient({ transport: c.transport as never, wallet: account });
    const { orders, grouping } = buildOrders({ asset: 0, szDecimals: 5, isBuy: true, size: 0.001, kind: 'market', price: 58000, takeProfit: 61000, stopLoss: 55000 });
    const res = await agent.order({ orders, grouping, builder: { b: '0x1111111111111111111111111111111111111111', f: 80 } });
    const action = c.sent[0]!.action as { orders: unknown[]; grouping: string; builder: { b: string; f: number } };
    expect(action.orders).toHaveLength(3);
    expect(action.grouping).toBe('normalTpsl');
    expect(action.builder).toEqual({ b: '0x1111111111111111111111111111111111111111', f: 80 });
    expect(describeStatuses((res as { response: { data: { statuses: unknown } } }).response.data.statuses)).toMatch(/placed/);
  });

  it('says plainly what Hyperliquid answered, and raises its errors', () => {
    expect(describeStatuses([{ filled: { totalSz: '0.001', avgPx: '58010' } }])).toBe('Filled 0.001 at $58,010.');
    expect(() => describeStatuses([{ error: 'Insufficient margin to place order.' }])).toThrow(/Insufficient margin/);
  });
});

describe('margin with thousands separators', () => {
  it('groups the whole part and keeps what was typed after the point', async () => {
    const { groupThousands } = await import('./walletPerpsTrade');
    expect(groupThousands('527608')).toBe('527,608');
    expect(groupThousands('527,6081')).toBe('5,276,081');
    expect(groupThousands('1234.')).toBe('1,234.');
    expect(groupThousands('1234.50')).toBe('1,234.50');
    expect(groupThousands('12')).toBe('12');
    expect(groupThousands('')).toBe('');
    expect(groupThousands('Market')).toBe('Market');
  });
});
