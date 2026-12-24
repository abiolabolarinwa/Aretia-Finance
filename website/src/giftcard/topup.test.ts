import { describe, expect, it } from 'vitest';
import { moveDollars, usdcElsewhere } from './topup';

const row = (chain: string, address: string | null, value: number) => ({ chain, address, symbol: 'USDC', decimals: 6, value });

describe('GiftCard top-up', () => {
  it('lists only official USDC on other networks, largest first', () => {
    const rows = usdcElsewhere([
      row('solana', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 100),
      row('base', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 20.567),
      row('base', '0x0000000000000000000000000000000000000bad', 50),
      row('ethereum', null, 30),
      row('arc', '0x3600000000000000000000000000000000000000', 9),
    ]);
    expect(rows).toEqual([{ chain: 'solana', name: 'Solana', usd: 100 }, { chain: 'base', name: 'Base', usd: 20.56 }]);
  });
  it('moves what is missing plus 3%, at least $2, at most what is held', () => {
    expect(moveDollars(10_000_000n, 100)).toBe(10.3);
    expect(moveDollars(500_000n, 100)).toBe(2);
    expect(moveDollars(50_000_000n, 20)).toBe(20);
    expect(moveDollars(1_000_000n, 1.5)).toBeNull();
  });
});
