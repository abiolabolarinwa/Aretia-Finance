import { describe, expect, it } from 'vitest';
import { convertTargets, findToken, MOVE_TOKENS, rawAmount, routerRef } from './ownerAdminMoney';

describe('owner Move revenue', () => {
  it('finds each held token the server reports', () => {
    for (const [chain, asset] of [['Solana', 'SOL'], ['Solana', 'USDC'], ['Solana', 'USDT'], ['Ethereum', 'ETH'], ['BNB Chain', 'BNB'], ['Polygon', 'POL'], ['Polygon', 'USDT']]) expect(findToken(chain!, asset!)).toBeTruthy();
  });
  it('converts only into the stablecoins of the same chain', () => {
    expect(convertTargets(findToken('Solana', 'SOL')!).map((t) => t.symbol)).toEqual(['USDC', 'USDT']);
    expect(convertTargets(findToken('BNB Chain', 'USDC')!).map((t) => t.symbol)).toEqual(['USDT']);
    for (const t of MOVE_TOKENS) for (const x of convertTargets(t)) expect(x.chain).toBe(t.chain);
  });
  it('names native coins as the router expects', () => {
    expect(routerRef(findToken('Solana', 'SOL')!)).toBe('So11111111111111111111111111111111111111112');
    expect(routerRef(findToken('Ethereum', 'ETH')!)).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
  });
  it('reads amounts strictly', () => {
    expect(rawAmount('1.5', 6)).toBe(1_500_000n);
    expect(rawAmount('0', 6)).toBeNull();
    expect(rawAmount('abc', 6)).toBeNull();
    expect(rawAmount('-1', 6)).toBeNull();
  });
});
