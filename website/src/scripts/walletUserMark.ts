/**
 * Each person's own Aretia mark (owner, 2026-12-11): the Aretia logo with its white inside unchanged and the outer shape in a colour of
 * their own. The colour comes from who they are (their @username, else their first wallet address), so it is fixed from the moment they
 * register, the same on every device, and needs nothing stored.
 */
import markSvg from '../../public/assets/logo-mark-white-inside.svg?raw';

/** Colours for the outer shape: clear on white and on dark, with the white inside readable on each. Indigo first (Aretia's own). */
export const MARK_COLOURS = ['#4f46e5', '#0070c0', '#0e9f6e', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#65a30d', '#c026d3', '#2563eb', '#ea580c', '#0d9488', '#9333ea', '#be123c', '#475569'] as const;

/** The colour for a person. Pure: the same name or address always gives the same colour. */
export function markColour(seed: string | null | undefined): string {
  const s = (seed ?? '').trim().toLowerCase().replace(/^@/, '');
  if (!s) return MARK_COLOURS[0];
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return MARK_COLOURS[(h >>> 0) % MARK_COLOURS.length]!;
}

/** The mark as SVG text in `colour`. Pure. */
export function markSvgIn(colour: string): string {
  const safe = /^#[0-9a-fA-F]{6}$/.test(colour) ? colour : MARK_COLOURS[0];
  return markSvg.replace(/fill="#0070C0"/i, `fill="${safe}"`);
}

/** An element showing the person's mark, `size` pixels wide. */
export function userMark(seed: string | null | undefined, size = 34): HTMLElement {
  const span = document.createElement('span');
  span.className = 'wapp-umark';
  span.setAttribute('aria-hidden', 'true');
  span.style.cssText = `display:inline-grid;place-items:center;flex:none;width:${size}px;height:${size}px`;
  span.innerHTML = markSvgIn(markColour(seed));
  const svg = span.firstElementChild as SVGElement | null;
  if (svg) {
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
  }
  return span;
}
