import { describe, expect, it } from 'vitest';
import { arrivalWait, oneTap } from './walletOneTap';

const ok = { payUsd: 50, impactBps: 20, notes: 0, needsAck: false };
describe('oneTap', () => {
  it('sends an ordinary trade at once', () => {
    expect(oneTap(ok)).toBe(true);
    expect(oneTap({ ...ok, impactBps: null })).toBe(true);
  });
  it('keeps the second look for large, price-moving, noted or risky trades, and when the value is unknown', () => {
    for (const x of [{ payUsd: 1_001 }, { payUsd: null }, { impactBps: 301 }, { notes: 1 }, { needsAck: true }]) expect(oneTap({ ...ok, ...x })).toBe(false);
  });
});
describe('arrivalWait', () => {
  it('asks often at first and stays well inside the server limit of 120 a minute', () => {
    let t = 0;
    let n = 0;
    while (t < 60_000) { t += arrivalWait(t); n++; }
    expect(arrivalWait(0)).toBeLessThan(1_000);
    expect(n).toBeLessThan(60);
  });
});
