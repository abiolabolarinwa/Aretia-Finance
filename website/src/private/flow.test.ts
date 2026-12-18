import { describe, expect, it } from 'vitest';
import { privateNetwork } from './core';
import { entryCalls, feeAlreadyPaid, rememberFeePaid } from './flow';

const net = privateNetwork('polygon', false);
const me = '0x' + '1'.repeat(40);
const railgun = '0x' + '2'.repeat(40);
const shield = { to: railgun, data: '0xshield' };

describe('entryCalls', () => {
  it('pays the 5% to the fee wallet, approves exactly the rest, then shields', () => {
    const calls = entryCalls(net, me, railgun, 1_000_000_000n, 0n, shield, false);
    expect(calls.map((c) => c.label)).toEqual(['Aretia fee (5%)', 'Allow Railgun to take the USDC', 'Move into your private balance']);
    expect(calls[0].to).toBe(net.usdc);
    expect(calls[0].data).toBe('0xa9059cbb' + 'eb8725e16e504036c2166aa47804d88ecc4d0945'.padStart(64, '0') + (50_000_000n).toString(16).padStart(64, '0'));
    expect(calls[1].data.endsWith((950_000_000n).toString(16).padStart(64, '0'))).toBe(true);
  });
  it('skips the approval when allowed already and the fee when paid already', () => {
    expect(entryCalls(net, me, railgun, 1_000_000_000n, 950_000_000n, shield, true).map((c) => c.label)).toEqual(['Move into your private balance']);
  });
});

describe('fee paid memory', () => {
  it('remembers one paid fee for a day, for the same account, network and amount', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    rememberFeePaid(store, 'polygon', me, 5n, 0);
    expect(feeAlreadyPaid(store, 'polygon', me.toUpperCase().replace('0X', '0x'), 5n, 1000)).toBe(true);
    expect(feeAlreadyPaid(store, 'ethereum', me, 5n, 1000)).toBe(false);
    expect(feeAlreadyPaid(store, 'polygon', me, 6n, 1000)).toBe(false);
    expect(feeAlreadyPaid(store, 'polygon', me, 5n, 90_000_000)).toBe(false);
  });
});
