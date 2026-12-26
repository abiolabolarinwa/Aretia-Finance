import { describe as group, expect, it } from 'vitest';
import { describe, overall, span } from './statusPage';

const now = Date.parse('2026-12-26T06:00:00Z');

group('status page words', () => {
  it('says how far behind in minutes or hours', () => {
    expect(span(14002)).toBe('4 hours');
    expect(span(600)).toBe('10 minutes');
    expect(describe({ id: 'base', state: 'down', behindSeconds: 14002, lastUpdate: '2026-12-26T05:58:00Z' }, now)).toBe('About 4 hours behind');
    expect(describe({ id: 'solana', state: 'live', behindSeconds: 0, lastUpdate: null }, now)).toBe('Up to date');
  });

  it('names the delayed networks in the headline, and says when the app is not answering', () => {
    expect(overall(true, [{ id: 'base', state: 'down', behindSeconds: 9000, lastUpdate: null }]).text).toBe('Working. Prices are delayed on Base');
    expect(overall(true, []).state).toBe('live');
    expect(overall(false, []).state).toBe('down');
  });
});
