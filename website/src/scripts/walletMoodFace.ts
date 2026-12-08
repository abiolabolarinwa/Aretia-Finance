/**
 * Aretia's own animated face beside the balance (computers). It reacts to how far the wallet's value has moved in the last day:
 * thrilled (+5% or more), happy, calm, worried, shocked (-5% or less). It blinks, glances around and breathes while idle, and when
 * the mood changes it hops (up) or shakes its head (down). Drawn in SVG; every part moves with CSS (see wallet/index.astro).
 */
export type FaceLevel = 'thrilled' | 'happy' | 'calm' | 'worried' | 'shocked';

/** The face for a change of `pct` percent over the last day (null: not known yet). Pure. */
export function faceLevel(pct: number | null): FaceLevel {
  if (pct === null || !Number.isFinite(pct)) return 'calm';
  if (pct >= 5) return 'thrilled';
  if (pct >= 0.5) return 'happy';
  if (pct <= -5) return 'shocked';
  if (pct <= -0.5) return 'worried';
  return 'calm';
}

const SVG = 'http://www.w3.org/2000/svg';

function part(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** Builds the face. `set(level)` changes its expression; a change plays the hop or the head shake. */
export function createMoodFace(): { el: HTMLElement; set(level: FaceLevel): void } {
  const el = document.createElement('span');
  el.className = 'amf';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.level = 'calm';
  const svg = part('svg', { viewBox: '0 0 64 64', width: '30', height: '30', class: 'amf__svg' });
  const head = part('g', { class: 'amf__head' });
  head.append(
    part('ellipse', { cx: '32', cy: '35', rx: '23', ry: '25', class: 'amf__skin' }),
    part('ellipse', { cx: '10', cy: '37', rx: '4', ry: '6', class: 'amf__skin' }),
    part('ellipse', { cx: '54', cy: '37', rx: '4', ry: '6', class: 'amf__skin' }),
    part('ellipse', { cx: '19', cy: '45', rx: '5', ry: '3', class: 'amf__cheek' }),
    part('ellipse', { cx: '45', cy: '45', rx: '5', ry: '3', class: 'amf__cheek' }),
  );
  // Eyebrows: one path per side, tilted by the mood.
  const browL = part('path', { d: 'M17 24 Q23 21 28 24', class: 'amf__brow amf__brow--l' });
  const browR = part('path', { d: 'M36 24 Q41 21 47 24', class: 'amf__brow amf__brow--r' });
  // Eyes: white, pupil (glances), lid (blinks).
  const eye = (cx: number): SVGElement => {
    const g = part('g', { class: 'amf__eye' });
    g.append(
      part('ellipse', { cx: String(cx), cy: '33', rx: '5.2', ry: '6', class: 'amf__white' }),
      part('circle', { cx: String(cx), cy: '34', r: '3', class: 'amf__pupil' }),
      part('circle', { cx: String(cx + 1.2), cy: '32.6', r: '1', class: 'amf__glint' }),
      part('rect', { x: String(cx - 6), y: '26', width: '12', height: '14', class: 'amf__lid' }),
    );
    return g;
  };
  // One mouth per mood; the shown one fades and scales in.
  const mouths = part('g', { class: 'amf__mouths' });
  mouths.append(
    part('path', { d: 'M21 46 Q32 60 43 46 Q32 51 21 46 Z', class: 'amf__mouth amf__mouth--thrilled' }),
    part('path', { d: 'M23 47 Q32 54 41 47', class: 'amf__mouth amf__mouth--happy amf__line' }),
    part('path', { d: 'M25 49 Q32 51.5 39 49', class: 'amf__mouth amf__mouth--calm amf__line' }),
    part('path', { d: 'M24 52 Q32 46 40 52', class: 'amf__mouth amf__mouth--worried amf__line' }),
    part('ellipse', { cx: '32', cy: '51', rx: '4.2', ry: '5', class: 'amf__mouth amf__mouth--shocked' }),
  );
  head.append(browL, browR, eye(23), eye(41), mouths);
  svg.append(head);
  el.append(svg);

  let level: FaceLevel = 'calm';
  const rank: Record<FaceLevel, number> = { shocked: 0, worried: 1, calm: 2, happy: 3, thrilled: 4 };
  return {
    el,
    set(next: FaceLevel): void {
      if (next === level) return;
      const up = rank[next] > rank[level];
      level = next;
      el.dataset.level = next;
      el.classList.remove('is-hop', 'is-shake');
      void el.offsetWidth;
      el.classList.add(up ? 'is-hop' : 'is-shake');
    },
  };
}
