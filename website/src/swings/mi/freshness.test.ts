import { describe, expect, it } from 'vitest';
import { networkFreshness } from './freshness';

const now = Date.parse('2026-12-26T06:05:00Z');
const at = (min: number) => new Date(now - min * 60_000).toISOString();

describe('networkFreshness', () => {
  it('calls a caught-up network live', () => {
    const [n] = networkFreshness([{ chain: 'ethereum', state: 'ok', lagBlocks: 0, lastSuccessAt: at(1) }], now);
    expect(n).toMatchObject({ id: 'ethereum', state: 'live', behindSeconds: 0, lagging: 0 });
  });

  it('counts blocks behind as time: 7,001 Base blocks is hours, so down even though each run worked', () => {
    const [n] = networkFreshness([{ chain: 'base', state: 'ok', lagBlocks: 7001, lastSuccessAt: at(2) }], now);
    expect(n.behindSeconds).toBe(14002);
    expect(n.state).toBe('down');
  });

  it('is delayed when one exchange is failing and the rest are fine', () => {
    const [n] = networkFreshness(
      [
        { chain: 'bnb', state: 'ok', lagBlocks: 10, lastSuccessAt: at(1) },
        { chain: 'bnb', state: 'failing', lagBlocks: 20, lastSuccessAt: at(20) },
      ],
      now,
    );
    expect(n).toMatchObject({ state: 'delayed', lagging: 1, exchanges: 2 });
  });

  it('is down when nothing has updated for 15 minutes, and leaves out switched-off exchanges', () => {
    const out = networkFreshness(
      [
        { chain: 'polygon', state: 'ok', lagBlocks: 0, lastSuccessAt: at(16) },
        { chain: 'polygon', state: 'disabled', lagBlocks: null, lastSuccessAt: null },
      ],
      now,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ state: 'down', exchanges: 1 });
  });
});
