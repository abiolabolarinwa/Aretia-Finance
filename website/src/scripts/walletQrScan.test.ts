import { describe, expect, it } from 'vitest';
import { parseScanned } from './walletQrScan';

const SOL = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';

describe('reading a scanned payment code', () => {
  it('takes a plain address', () => {
    expect(parseScanned(` ${SOL} `)).toEqual({ address: SOL, kind: 'solana', amount: null, token: null });
    expect(parseScanned(EVM)?.kind).toBe('evm');
  });
  it('reads a Solana Pay link with an amount and a token', () => {
    expect(parseScanned(`solana:${SOL}?amount=12.5&spl-token=${USDC}&label=Shop`)).toEqual({ address: SOL, kind: 'solana', amount: '12.5', token: USDC });
  });
  it('drops an amount that is not a plain number', () => {
    expect(parseScanned(`solana:${SOL}?amount=1e9`)?.amount).toBeNull();
  });
  it('takes only the address from an Ethereum-style link', () => {
    expect(parseScanned(`ethereum:${EVM}@137?value=1e18`)).toEqual({ address: EVM, kind: 'evm', amount: null, token: null });
  });
  it('refuses anything else', () => {
    expect(parseScanned('https://example.com')).toBeNull();
    expect(parseScanned('')).toBeNull();
  });
});
