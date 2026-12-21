import { describe, expect, it } from 'vitest';
import { KEEP_MS, KEEP_ROWS, keepBalances, keptBalances } from './walletBalanceCache';

const mem = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe('kept wallet balances', () => {
  it('keeps the most valuable rows per wallet and shows them for a month', () => {
    const s = mem();
    const rows = Array.from({ length: KEEP_ROWS + 5 }, (_, i) => ({ mint: String(i), value: i === 3 ? null : i }));
    keepBalances(s, 'evm', '0xABC', rows, 1000);
    const k = keptBalances<{ mint: string; value: number | null }>(s, 'evm', '0xabc', 2000)!;
    expect(k.rows).toHaveLength(KEEP_ROWS);
    expect(k.rows[0]!.value).toBe(KEEP_ROWS + 4);
    expect(keptBalances(s, 'sol', '0xABC', 2000)).toBeNull();
    expect(keptBalances(s, 'evm', '0xabc', 1000 + KEEP_MS + 1)).toBeNull();
  });
  it('ignores broken or missing storage', () => {
    const s = mem();
    s.setItem('aretia-bal:sol:X', '{bad');
    expect(keptBalances(s, 'sol', 'X')).toBeNull();
    expect(keptBalances(null, 'sol', 'X')).toBeNull();
    expect(() => keepBalances({ getItem: () => null, setItem: () => { throw new Error('full'); } }, 'sol', 'X', [])).not.toThrow();
  });
});
