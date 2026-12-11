import { describe, expect, it } from 'vitest';
import { markColour, markSvgIn, MARK_COLOURS } from './walletUserMark';

describe('each person’s Aretia mark', () => {
  it('gives the same colour for the same wallet, and spreads people over the colours', () => {
    const a = 'Cdh9xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxFzhT';
    expect(markColour(a)).toBe(markColour(a));
    expect(MARK_COLOURS).toContain(markColour(a));
    const seen = new Set(Array.from({ length: 200 }, (_, i) => markColour(`wallet-${i}`)));
    expect(seen.size).toBeGreaterThan(10);
    expect(markColour(null)).toBe(MARK_COLOURS[0]);
  });
  it('recolours only the outer shape and keeps the white inside', () => {
    const svg = markSvgIn('#db2777');
    expect(svg).toContain('fill="#db2777"');
    expect(svg).toContain('fill="#fff"');
    expect(svg).not.toMatch(/#0070C0/i);
    expect(markSvgIn('red;evil')).toContain(`fill="${MARK_COLOURS[0]}"`);
  });
});
