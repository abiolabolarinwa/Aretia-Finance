import { describe, expect, it } from 'vitest';
import { checkSolanaMove, leastToArrive, RELAY_SOLANA_PROGRAM } from './relaySolana';
import fixture from './relaySolana.fixture.json';

const ME = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const ACCOUNT = '0x1111111111111111111111111111111111111111';
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a deep copy of a JSON fixture, edited freely in tests
const fresh = (): Record<string, any> => JSON.parse(JSON.stringify(fixture));

describe('leastToArrive', () => {
  it('allows up to $1 on small moves, 5% on large ones, never past 15%', () => {
    expect(leastToArrive(10_000_000n)).toBe(9_000_000n);
    expect(leastToArrive(100_000_000n)).toBe(95_000_000n);
    expect(leastToArrive(5_000_000n)).toBe(4_250_000n);
  });
});

describe('checkSolanaMove (a real Relay quote, Solana USDC to perps)', () => {
  it('accepts the quote as asked', () => {
    const c = checkSolanaMove(fresh(), 10_000_000n, ME, ACCOUNT);
    expect(c.instructions.some((i) => i.programId === RELAY_SOLANA_PROGRAM)).toBe(true);
    expect(c.minOut).toBeGreaterThanOrEqual(9_500_000n);
    expect(c.requestId).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('refuses a different amount, account or token', () => {
    expect(() => checkSolanaMove(fresh(), 20_000_000n, ME, ACCOUNT)).toThrow(/different amount/);
    expect(() => checkSolanaMove(fresh(), 10_000_000n, ME, '0x' + '2'.repeat(40))).toThrow(/different account/);
    const j = fresh();
    j.details.currencyOut.currency.chainId = 42161;
    expect(() => checkSolanaMove(j, 10_000_000n, ME, ACCOUNT)).toThrow(/perps USDC/);
  });
  it('refuses an unknown program or another signer', () => {
    const j = fresh();
    j.steps[0].items[0].data.instructions[0].programId = 'BPFLoaderUpgradeab1e11111111111111111111111';
    expect(() => checkSolanaMove(j, 10_000_000n, ME, ACCOUNT)).toThrow(/does not trust/);
    const k = fresh();
    k.steps[0].items[0].data.instructions[0].keys[0].isSigner = true;
    expect(() => checkSolanaMove(k, 10_000_000n, ME, ACCOUNT)).toThrow(/signer other/);
  });
  it('refuses when too little would arrive', () => {
    const j = fresh();
    j.details.currencyOut.minimumAmount = '880000000';
    expect(() => checkSolanaMove(j, 10_000_000n, ME, ACCOUNT)).toThrow(/at least 8.80 of 10.00/);
    const k = fresh();
    k.details.currencyOut.minimumAmount = '910000000';
    expect(checkSolanaMove(k, 10_000_000n, ME, ACCOUNT).minOut).toBe(9_100_000n);
  });
});
