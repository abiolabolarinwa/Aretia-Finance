import { describe, expect, it } from 'vitest';
import { ARETIA_FEE_BPS, DEFAULT_FEE_CONFIG, liveFeeConfig, planAretiaFee, planSellFee } from './fee';
import { SWAP_FEE_WALLET } from '../../scripts/walletTools';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WSOL = 'So11111111111111111111111111111111111111112';
const TOKEN = 'Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk';
const EVM_FEE = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const live = liveFeeConfig(EVM_FEE);

describe('the Aretia fee on a sale', () => {
  it('charges 0.58% of the minimum received when a token is sold for a stablecoin or SOL', () => {
    expect(planSellFee(1_000_000n, 'solana', live, TOKEN, USDC)).toEqual({ state: 'ready', fee: (1_000_000n * BigInt(ARETIA_FEE_BPS)) / 10_000n, treasury: SWAP_FEE_WALLET });
    expect(planSellFee(10_000_000n, 'solana', live, TOKEN, WSOL).state).toBe('ready');
  });

  it('never charges twice: a swap paid with a stablecoin pays from the input, not the output', () => {
    expect(planAretiaFee(1_000_000n, 'solana', live, USDC, ).state).toBe('ready');
    expect(planSellFee(1_000_000n, 'solana', live, USDC, WSOL).state).toBe('off');
  });

  it('charges nothing on a token-for-token swap, nor when the fee is switched off', () => {
    expect(planSellFee(1_000_000n, 'solana', live, TOKEN, 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263').state).toBe('off');
    expect(planSellFee(1_000_000n, 'solana', DEFAULT_FEE_CONFIG, TOKEN, USDC).state).toBe('off');
  });

  it('is blocked, not skipped, on an EVM network with no fee address', () => {
    const r = planSellFee(1_000_000n, 'bnb', liveFeeConfig(), '0x1111111111111111111111111111111111111111', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d');
    expect(r.state).toBe('blocked');
  });
});
