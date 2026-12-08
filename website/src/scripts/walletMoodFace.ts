/**
 * Aretia's own animated character beside the balance (computers): 18 poses. Twelve follow how far the wallet's value moved in the
 * last day, from laughing (+20% or more) to a facepalm (-35% or worse); six follow what is happening: waving before a wallet is
 * connected, a laptop while the balance loads, thinking while there is not yet a day of history, a finger to the lips while the
 * balance is hidden, a shrug for an empty wallet, fingers crossed while the cursor is on Deposit.
 * It breathes, blinks and glances while idle; a better pose arrives with a hop, a worse one with a head shake. Drawn in SVG from
 * parts that change shape; the motion is CSS (see wallet/index.astro).
 */
export type FaceLevel = 'thrilled' | 'happy' | 'calm' | 'worried' | 'shocked';
export type Pose =
  | 'laugh'
  | 'tongue'
  | 'wink'
  | 'grin'
  | 'smile'
  | 'calm'
  | 'skeptical'
  | 'worried'
  | 'sad'
  | 'cheeks'
  | 'angry'
  | 'facepalm'
  | 'wave'
  | 'laptop'
  | 'thinking'
  | 'shush'
  | 'shrug'
  | 'crossed';

export const POSES: readonly Pose[] = ['laugh', 'tongue', 'wink', 'grin', 'smile', 'calm', 'skeptical', 'worried', 'sad', 'cheeks', 'angry', 'facepalm', 'wave', 'laptop', 'thinking', 'shush', 'shrug', 'crossed'];

/** Kept for callers that only need the broad mood. Pure. */
export function faceLevel(pct: number | null): FaceLevel {
  if (pct === null || !Number.isFinite(pct)) return 'calm';
  if (pct >= 5) return 'thrilled';
  if (pct >= 0.5) return 'happy';
  if (pct <= -5) return 'shocked';
  if (pct <= -0.5) return 'worried';
  return 'calm';
}

/** The pose for a change of `pct` percent over the last day. Pure. */
export function poseForChange(pct: number): Pose {
  if (pct >= 20) return 'laugh';
  if (pct >= 10) return 'tongue';
  if (pct >= 5) return 'wink';
  if (pct >= 2) return 'grin';
  if (pct >= 0.5) return 'smile';
  if (pct > -0.5) return 'calm';
  if (pct > -2) return 'skeptical';
  if (pct > -5) return 'worried';
  if (pct > -10) return 'sad';
  if (pct > -20) return 'cheeks';
  if (pct > -35) return 'angry';
  return 'facepalm';
}

export interface FaceState {
  connected: boolean;
  loading: boolean;
  hidden: boolean;
  usd: number | null;
  changePct: number | null;
  /** True while the cursor is on Deposit. */
  depositHover: boolean;
}

/** The pose for the wallet's state: what is happening first, then the day's change. Pure. */
export function poseFor(s: FaceState): Pose {
  if (!s.connected) return 'wave';
  if (s.depositHover) return 'crossed';
  if (s.hidden) return 'shush';
  if (s.loading || s.usd === null) return 'laptop';
  if (s.usd === 0) return 'shrug';
  if (s.changePct === null) return 'thinking';
  return poseForChange(s.changePct);
}

/** Better poses rank higher: moving up hops, moving down shakes. */
const RANK: Record<Pose, number> = { laugh: 11, tongue: 10, wink: 9, grin: 8, smile: 7, calm: 6, skeptical: 5, worried: 4, sad: 3, cheeks: 2, angry: 1, facepalm: 0, wave: 6, laptop: 6, thinking: 6, shush: 6, shrug: 6, crossed: 7 };

// ---- the parts each pose uses (paths in a 64 x 64 box; the head is centred at 32, 34)

const BROWS: Record<string, [string, string]> = {
  rest: ['M18 24 Q23 21.5 28 24', 'M36 24 Q41 21.5 46 24'],
  up: ['M18 21 Q23 18 28 21', 'M36 21 Q41 18 46 21'],
  high: ['M18 19 Q23 15.5 28 19', 'M36 19 Q41 15.5 46 19'],
  worried: ['M18 23 Q23 22 28 19.5', 'M36 19.5 Q41 22 46 23'],
  angry: ['M18 20 Q23 22 28 25.5', 'M36 25.5 Q41 22 46 20'],
  skeptical: ['M18 24 Q23 23 28 24.5', 'M36 20 Q41 16.5 46 20'],
  flat: ['M18 23 L28 23', 'M36 23 L46 23'],
};

/** Eye shapes: 'open' draws white + pupil; the others are lines over closed eyes. */
const EYES: Record<string, [string, string]> = {
  open: ['', ''],
  wide: ['', ''],
  happy: ['M18 33 Q23 28 28 33', 'M36 33 Q41 28 46 33'],
  laugh: ['M18 32 Q23 28.5 28 32 M18 32 Q23 30 28 32', 'M36 32 Q41 28.5 46 32 M36 32 Q41 30 46 32'],
  winkL: ['M18 33 Q23 29 28 33', ''],
  closed: ['M18 33 Q23 35.5 28 33', 'M36 33 Q41 35.5 46 33'],
  up: ['', ''],
};

const MOUTHS: Record<string, { d: string; fill: boolean }> = {
  laugh: { d: 'M19 44 Q32 62 45 44 Q32 49 19 44 Z', fill: true },
  grin: { d: 'M21 45 Q32 58 43 45 Q32 49 21 45 Z', fill: true },
  smile: { d: 'M23 46 Q32 54 41 46', fill: false },
  calm: { d: 'M25 49 Q32 51.5 39 49', fill: false },
  flat: { d: 'M25 50 L39 50', fill: false },
  side: { d: 'M26 50 Q33 48 39 47', fill: false },
  worried: { d: 'M24 51 Q32 47 40 51 Q36 49 32 49 Q28 49 24 51', fill: false },
  sad: { d: 'M23 53 Q32 45 41 53', fill: false },
  o: { d: 'M28 50 A4.2 5 0 1 0 36.4 50 A4.2 5 0 1 0 28 50 Z', fill: true },
  bigO: { d: 'M27 50 A5.2 6.4 0 1 0 37.4 50 A5.2 6.4 0 1 0 27 50 Z', fill: true },
  angry: { d: 'M24 52 Q32 48 40 52 L40 53 Q32 50 24 53 Z', fill: true },
  shush: { d: 'M27 50 Q32 48 37 50', fill: false },
  tongue: { d: 'M21 45 Q32 57 43 45 Q32 49 21 45 Z', fill: true },
};

interface Spec {
  brows: keyof typeof BROWS;
  eyes: keyof typeof EYES;
  mouth: keyof typeof MOUTHS;
  /** Extra drawings: hands, a body, a laptop, a tongue. */
  extras: string[];
  cheeks?: boolean;
}

const SPECS: Record<Pose, Spec> = {
  laugh: { brows: 'up', eyes: 'laugh', mouth: 'laugh', extras: ['tears'], cheeks: true },
  tongue: { brows: 'up', eyes: 'winkL', mouth: 'tongue', extras: ['tongue'], cheeks: true },
  wink: { brows: 'up', eyes: 'winkL', mouth: 'grin', extras: [], cheeks: true },
  grin: { brows: 'up', eyes: 'happy', mouth: 'grin', extras: [], cheeks: true },
  smile: { brows: 'rest', eyes: 'open', mouth: 'smile', extras: [], cheeks: true },
  calm: { brows: 'rest', eyes: 'open', mouth: 'calm', extras: [] },
  skeptical: { brows: 'skeptical', eyes: 'open', mouth: 'side', extras: [] },
  worried: { brows: 'worried', eyes: 'open', mouth: 'worried', extras: [] },
  sad: { brows: 'worried', eyes: 'open', mouth: 'sad', extras: ['tear'] },
  cheeks: { brows: 'high', eyes: 'wide', mouth: 'bigO', extras: ['cheekHands'] },
  angry: { brows: 'angry', eyes: 'open', mouth: 'angry', extras: ['steam'] },
  facepalm: { brows: 'worried', eyes: 'closed', mouth: 'flat', extras: ['palm'] },
  wave: { brows: 'up', eyes: 'open', mouth: 'grin', extras: ['waveHand'], cheeks: true },
  laptop: { brows: 'rest', eyes: 'open', mouth: 'calm', extras: ['laptop'] },
  thinking: { brows: 'skeptical', eyes: 'up', mouth: 'side', extras: ['chinHand'] },
  shush: { brows: 'up', eyes: 'open', mouth: 'shush', extras: ['shushFinger'] },
  shrug: { brows: 'up', eyes: 'open', mouth: 'flat', extras: ['shrugHands'] },
  crossed: { brows: 'up', eyes: 'happy', mouth: 'grin', extras: ['crossedFingers'], cheeks: true },
};

const SVG = 'http://www.w3.org/2000/svg';
let faces = 0;
const SKIN = 'amf__skin';

function part(tag: string, attrs: Record<string, string>): SVGElement {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** A hand: a rounded palm with an optional raised finger, at (x, y), turned by `rot` degrees. */
function hand(x: number, y: number, rot: number, finger: boolean, cls = ''): SVGElement {
  // The place is on the outer group; any motion (a wave, a tap) is on the inner one, so CSS never replaces the place.
  const g = part('g', { transform: `translate(${x} ${y}) rotate(${rot})`, class: 'amf__hand' });
  const inner = part('g', { class: `amf__hand-move ${cls}` });
  inner.append(part('rect', { x: '-5', y: '-4', width: '10', height: '9', rx: '4', class: SKIN }));
  if (finger) inner.append(part('rect', { x: '-1.6', y: '-12', width: '3.2', height: '10', rx: '1.6', class: SKIN }));
  g.append(inner);
  return g;
}

function extra(name: string): SVGElement {
  const g = part('g', { class: `amf__x amf__x--${name}` });
  switch (name) {
    case 'tears':
      g.append(part('path', { d: 'M15 36 q-2 4 0 6 q2 -2 0 -6', class: 'amf__tear' }), part('path', { d: 'M49 36 q-2 4 0 6 q2 -2 0 -6', class: 'amf__tear' }));
      break;
    case 'tear':
      g.append(part('path', { d: 'M20 39 q-2.4 4.4 0 6.4 q2.4 -2 0 -6.4', class: 'amf__tear amf__tear--drip' }));
      break;
    case 'tongue':
      g.append(part('path', { d: 'M30 49 q0 8 5 8 q5 0 4 -8 z', class: 'amf__tongue' }));
      break;
    case 'steam':
      g.append(part('path', { d: 'M8 14 q3 -3 0 -6 M56 14 q-3 -3 0 -6', class: 'amf__steam' }));
      break;
    case 'cheekHands':
      g.append(hand(13, 46, 10, false), hand(51, 46, -10, false));
      break;
    case 'palm':
      g.append(part('rect', { x: '15', y: '20', width: '22', height: '18', rx: '8', class: `${SKIN} amf__palm` }));
      g.append(part('path', { d: 'M19 21 v-6 M24 20 v-7 M29 20 v-7 M34 21 v-6', class: 'amf__fingers' }));
      break;
    case 'waveHand':
      g.append(hand(57, 22, 18, true, 'amf__hand--wave'));
      break;
    case 'laptop':
      g.append(part('path', { d: 'M10 46 H54 L57 60 H7 Z', class: 'amf__laptop' }), part('circle', { cx: '32', cy: '53', r: '1.6', class: 'amf__laptop-dot' }));
      break;
    case 'chinHand':
      g.append(hand(40, 57, -20, true, 'amf__hand--chin'));
      break;
    case 'shushFinger':
      g.append(hand(32, 60, 0, true, 'amf__hand--shush'));
      break;
    case 'shrugHands':
      g.append(hand(5, 50, -35, false, 'amf__hand--shrug'), hand(59, 50, 35, false, 'amf__hand--shrug'));
      break;
    case 'crossedFingers':
      g.append(hand(52, 56, -8, false));
      g.append(part('rect', { x: '49.5', y: '42', width: '3.2', height: '11', rx: '1.6', transform: 'rotate(-14 51 48)', class: SKIN }), part('rect', { x: '51', y: '42', width: '3.2', height: '11', rx: '1.6', transform: 'rotate(12 52 48)', class: `${SKIN} amf__finger-over` }));
      break;
  }
  return g;
}

/** Builds the character. `set(pose)` changes it; a change plays the hop or the head shake. */
export function createMoodFace(): { el: HTMLElement; set(pose: Pose): void; pose(): Pose } {
  const el = document.createElement('span');
  el.className = 'amf';
  el.setAttribute('aria-hidden', 'true');
  const svg = part('svg', { viewBox: '0 0 64 64', width: '40', height: '40', class: 'amf__svg', 'shape-rendering': 'geometricPrecision' });
  // Shading, drawn once per face (ids must be unique on the page): lit skin, glossy eyes, a warm mouth.
  const id = `amf${++faces}`;
  const defs = part('defs', {});
  const grad = (gid: string, stops: [string, string][], attrs: Record<string, string>): SVGElement => {
    const g = part('radialGradient', { id: gid, ...attrs });
    for (const [offset, color] of stops) g.append(part('stop', { offset, 'stop-color': color }));
    return g;
  };
  defs.append(
    grad(`${id}-skin`, [['0', '#ffe2c4'], ['0.55', '#f7c393'], ['1', '#e39a68']], { cx: '0.4', cy: '0.32', r: '0.75' }),
    grad(`${id}-angry`, [['0', '#ffc2a8'], ['0.6', '#f58b6b'], ['1', '#d9573f']], { cx: '0.4', cy: '0.32', r: '0.75' }),
    grad(`${id}-eye`, [['0', '#ffffff'], ['0.8', '#ffffff'], ['1', '#e6e9f0']], { cx: '0.45', cy: '0.4', r: '0.6' }),
    grad(`${id}-iris`, [['0', '#7a4a26'], ['0.7', '#3d2210'], ['1', '#1c0f06']], { cx: '0.4', cy: '0.35', r: '0.7' }),
    grad(`${id}-mouth`, [['0', '#8c2f22'], ['1', '#4a140c']], { cx: '0.5', cy: '0.3', r: '0.8' }),
  );
  el.style.setProperty('--amf-skin', `url(#${id}-skin)`);
  el.style.setProperty('--amf-angry', `url(#${id}-angry)`);
  el.style.setProperty('--amf-eye', `url(#${id}-eye)`);
  el.style.setProperty('--amf-iris', `url(#${id}-iris)`);
  el.style.setProperty('--amf-mouth', `url(#${id}-mouth)`);
  svg.append(defs);
  const head = part('g', { class: 'amf__head' });
  const ears = [part('ellipse', { cx: '9.5', cy: '36', rx: '4', ry: '6', class: SKIN }), part('ellipse', { cx: '54.5', cy: '36', rx: '4', ry: '6', class: SKIN })];
  const skull = part('ellipse', { cx: '32', cy: '34', rx: '23', ry: '25', class: SKIN });
  const shine = part('ellipse', { cx: '24', cy: '18', rx: '9', ry: '5', class: 'amf__shine' });
  const cheeks = part('g', { class: 'amf__cheeks' });
  cheeks.append(part('ellipse', { cx: '18', cy: '44', rx: '5', ry: '3', class: 'amf__cheek' }), part('ellipse', { cx: '46', cy: '44', rx: '5', ry: '3', class: 'amf__cheek' }));
  const freckles = part('path', { d: 'M17 40h.01M20 41h.01M44 41h.01M47 40h.01', class: 'amf__freckles' });
  const browL = part('path', { class: 'amf__brow' });
  const browR = part('path', { class: 'amf__brow' });
  const openEye = (cx: number): SVGElement => {
    const g = part('g', { class: 'amf__eye' });
    g.append(
      part('ellipse', { cx: String(cx), cy: '33', rx: '5.2', ry: '6', class: 'amf__white' }),
      part('circle', { cx: String(cx), cy: '34', r: '3', class: 'amf__pupil' }),
      part('circle', { cx: String(cx + 1.2), cy: '32.6', r: '1', class: 'amf__glint' }),
      part('rect', { x: String(cx - 6), y: '26', width: '12', height: '14', class: 'amf__lid' }),
    );
    return g;
  };
  const eyeL = openEye(23);
  const eyeR = openEye(41);
  const lineL = part('path', { class: 'amf__eyeline' });
  const lineR = part('path', { class: 'amf__eyeline' });
  const mouth = part('path', { class: 'amf__mouth' });
  const back = part('g', { class: 'amf__back' });
  const front = part('g', { class: 'amf__front' });
  head.append(...ears, skull, shine, cheeks, freckles, browL, browR, eyeL, eyeR, lineL, lineR, mouth);
  svg.append(back, head, front);
  el.append(svg);

  let current: Pose | null = null;
  const draw = (p: Pose): void => {
    const s = SPECS[p];
    el.dataset.pose = p;
    const [bl, br] = BROWS[s.brows]!;
    browL.setAttribute('d', bl);
    browR.setAttribute('d', br);
    const [el1, el2] = EYES[s.eyes]!;
    eyeL.style.display = el1 ? 'none' : '';
    eyeR.style.display = el2 ? 'none' : '';
    lineL.setAttribute('d', el1 || 'M0 0');
    lineR.setAttribute('d', el2 || 'M0 0');
    lineL.style.display = el1 ? '' : 'none';
    lineR.style.display = el2 ? '' : 'none';
    el.dataset.eyes = s.eyes;
    const m = MOUTHS[s.mouth]!;
    mouth.setAttribute('d', m.d);
    mouth.classList.toggle('is-fill', m.fill);
    cheeks.classList.toggle('is-on', !!s.cheeks);
    back.replaceChildren();
    front.replaceChildren();
    for (const x of s.extras) (x === 'laptop' ? front : x === 'tongue' || x === 'tears' || x === 'tear' ? head : front).append(extra(x));
    for (const old of head.querySelectorAll('.amf__x')) if (!s.extras.some((x) => old.classList.contains(`amf__x--${x}`))) old.remove();
  };
  draw('calm');
  current = 'calm';

  return {
    el,
    pose: () => current ?? 'calm',
    set(next: Pose): void {
      if (next === current) return;
      const up = RANK[next] >= RANK[current ?? 'calm'];
      current = next;
      draw(next);
      el.classList.remove('is-hop', 'is-shake');
      void el.offsetWidth;
      el.classList.add(up ? 'is-hop' : 'is-shake');
    },
  };
}
