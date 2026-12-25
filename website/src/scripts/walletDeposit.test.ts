import { describe, expect, it } from 'vitest';
import { depositNetworks } from './walletDeposit';

describe('Deposit: where USDC can be sent', () => {
  it('lists Solana and every EVM network with the right address, Hyperliquid first among them', () => {
    const n = depositNetworks('SoLAddr', '0xabc');
    expect(n.map((x) => x.id)).toEqual(['solana', 'hyperliquid', 'arbitrum', 'ethereum', 'base', 'bnb', 'polygon']);
    expect(n[0]!.address).toBe('SoLAddr');
    expect(n.slice(1).every((x) => x.address === '0xabc')).toBe(true);
    expect(n.find((x) => x.id === 'hyperliquid')!.note).toMatch(/perps balance/);
  });
  it('shows only what the connected wallet has', () => {
    expect(depositNetworks(null, null)).toEqual([]);
    expect(depositNetworks('S', null).map((x) => x.id)).toEqual(['solana']);
    expect(depositNetworks(null, '0x1')).toHaveLength(6);
  });
});

import { exchangeGuide } from './walletDeposit';
describe('Deposit: the fund-from-an-exchange guide', () => {
  it('picks Solana first, Base for Coinbase, and says the network in the exchange’s words', () => {
    const both = depositNetworks('SoL', '0xabc');
    expect(exchangeGuide('Binance', both)!.network).toBe('solana');
    expect(exchangeGuide('Binance', both)!.steps.join(' ')).toMatch(/SOL/);
    expect(exchangeGuide('Coinbase', both)!.network).toBe('base');
  });
  it('falls back to an EVM network without Solana, never Hyperliquid, and is null with no wallet', () => {
    expect(exchangeGuide('Bybit', depositNetworks(null, '0x1'))!.network).toBe('base');
    expect(exchangeGuide('Other', [])).toBeNull();
  });
});
