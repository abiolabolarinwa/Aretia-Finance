import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MARK_SRC, markSvg } from './loader';
import { isLoadingText } from './loadingMarks';

const loaderSource = readFileSync(new URL('./loader.ts', import.meta.url), 'utf8');

describe('the Aretia loading mark', () => {
  it('shows the current logo (not the old navy tile), hidden from screen readers (the message is the label)', () => {
    const html = markSvg(40);
    expect(MARK_SRC).toBe('/assets/logo-mark.svg');
    expect(html).toContain(`src="${MARK_SRC}"`);
    expect(html).toContain('class="aretia-mark"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('alt=""');
    expect(html).toContain('width:40px');
    expect(markSvg('1.15em')).toContain('width:1.15em');
    expect(html).not.toContain('aretia-mark__tile');
  });
  it('can fill and centre itself in the area it is placed in, for a list with nothing to show yet', () => {
    const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');
    expect(css).toMatch(/.aretia-loading--fill {[^}]*align-content: center;[^}]*min-height:/);
    expect(loaderSource).toContain('aretia-loading--fill');
  });
  it('recognises the loading messages the pages show, and nothing else', () => {
    for (const t of ['Loading…', 'Loading activity…', 'Checking the transfer…', 'Searching…', 'Waiting for your wallet to approve…', 'Analyzing this token. This can take up to a minute…'.replace('. This', ' this'), 'Working...', 'Looking for the pool this token trades on…'])
      expect(isLoadingText(t), t).toBe(true);
    for (const t of ['Loaded', 'Loading failed.', 'Check your connection…?', 'Nothing matches these filters right now.', 'Search', 'Your balance is 5', ''])
      expect(isLoadingText(t), t).toBe(false);
  });
  it('is styled for motion and for people who ask for less of it', () => {
    const css = readFileSync(new URL('../styles/global.css', import.meta.url), 'utf8');
    expect(css).toContain('@keyframes aretia-breathe');
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.aretia-mark \{/);
    expect(css).not.toContain('aretia-mark__tile');
  });
  it('is switched on for every page by the shared layout', () => {
    const base = readFileSync(new URL('../layouts/Base.astro', import.meta.url), 'utf8');
    expect(base).toContain('startLoadingMarks()');
  });
});
