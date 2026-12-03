import { describe, expect, it } from 'vitest';
import { planMove } from './walletMove';

const USDC_BASE = { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC' };
const USDC_SOL = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC' };

describe('Move: how a move is carried out', () => {
  it('sends to someone else on the same network, any coin', () => {
    expect(planMove('solana', { address: 'So111', symbol: 'SOL' }, { kind: 'other', address: 'abc' })).toEqual({ kind: 'send' });
  });
  it('bridges USDC to your own wallet on another network (Circle)', () => {
    expect(planMove('base', USDC_BASE, { kind: 'mine', network: 'solana' })).toEqual({ kind: 'bridge', from: 'base', to: 'solana' });
    expect(planMove('solana', USDC_SOL, { kind: 'mine', network: 'polygon' })).toEqual({ kind: 'bridge', from: 'solana', to: 'polygon' });
  });
  it('says why it cannot: nothing chosen, same wallet, not USDC, network without the bridge', () => {
    expect(planMove('base', null, null)).toMatchObject({ kind: 'blocked', reason: 'Choose what to move' });
    expect(planMove('base', USDC_BASE, null)).toMatchObject({ kind: 'blocked', reason: 'Choose where it goes' });
    expect(planMove('base', USDC_BASE, { kind: 'mine', network: 'base' })).toMatchObject({ kind: 'blocked' });
    expect(planMove('base', { address: '0xeee', symbol: 'ETH' }, { kind: 'mine', network: 'solana' })).toMatchObject({ kind: 'blocked', reason: 'Only USDC moves between networks' });
    expect(planMove('base', USDC_BASE, { kind: 'mine', network: 'bnb' })).toMatchObject({ kind: 'blocked', reason: expect.stringContaining('Solana, Ethereum, Base and Polygon') });
  });
});
