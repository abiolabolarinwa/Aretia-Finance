import { describe, expect, it } from 'vitest';
import { allInLine } from './walletAllIn';

describe('the all-in cost line', () => {
  it('names every cost and the least that arrives', () => {
    const r = allInLine({ feeBps: 58, impactBps: 12, network: 'about 0.00002 SOL', minOut: '1,000 BONK' });
    expect(r.text).toBe('All costs: Aretia fee 0.58% · price impact 0.12% · network about 0.00002 SOL. You get at least 1,000 BONK.');
    expect(r.warn).toBeNull();
    expect(r.totalPct).toBeCloseTo(0.7);
  });
  it('warns before a trade that loses more than 3%', () => {
    expect(allInLine({ feeBps: 58, impactBps: 400, network: null, minOut: '1 X' }).warn).toMatch(/4\.6%/);
  });
  it('still reads when nothing is known', () => {
    expect(allInLine({ feeBps: 0, impactBps: null, network: null, minOut: '1 X' }).text).toBe('All costs: included in the price. You get at least 1 X.');
  });
});
