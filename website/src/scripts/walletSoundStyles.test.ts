import { describe, expect, it } from 'vitest';
import { loadStyle, saveStyle, soundNotes } from './walletSound.js';

describe('the notification sounds', () => {
  it('keeps the direction in every sound', () => {
    for (const style of ['chime', 'bell'] as const) {
      const up = soundNotes(style, 'up');
      const down = soundNotes(style, 'down');
      expect(up[1]!.freq).toBeGreaterThan(up[0]!.freq);
      expect(down[1]!.freq).toBeLessThan(down[0]!.freq);
    }
    expect(soundNotes('soft', 'up')[0]!.freq).toBeGreaterThan(soundNotes('soft', 'down')[0]!.freq);
  });

  it('keeps the chime short: done within a second and a half', () => {
    for (const tone of ['up', 'down', 'info'] as const) expect(Math.max(...soundNotes('chime', tone).map((n) => n.at + n.length))).toBeLessThan(1.5);
  });

  it('remembers the choice, Chime when none was made', () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadStyle(s)).toBe('chime');
    saveStyle(s, 'soft');
    expect(loadStyle(s)).toBe('soft');
  });
});
