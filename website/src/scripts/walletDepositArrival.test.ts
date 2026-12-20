import { describe, expect, it } from 'vitest';
import { noteArrivals, type Seen } from './walletDepositArrival';

const mem = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};
const usdc = (amount: number): Seen => ({ id: 'usdc', symbol: 'USDC', amount, value: amount, icon: null });

describe('noteArrivals', () => {
  it('stays quiet on the first sighting, then reports what rose', () => {
    const s = mem();
    expect(noteArrivals('w1', [usdc(10)], s)).toEqual([]);
    expect(noteArrivals('w1', [usdc(60)], s)).toEqual([{ id: 'usdc', symbol: 'USDC', amount: 50, usd: 50, icon: null, total: 60 }]);
    expect(noteArrivals('w1', [usdc(20)], s)).toEqual([]);
    expect(noteArrivals('w2', [usdc(100)], s)).toEqual([]);
  });
  it('reports a new token', () => {
    const s = mem();
    noteArrivals('w', [usdc(5)], s);
    const got = noteArrivals('w', [usdc(5), { id: 'bonk', symbol: 'BONK', amount: 1000, value: 2, icon: null }], s);
    expect(got.map((a) => a.symbol)).toEqual(['BONK']);
  });
});
