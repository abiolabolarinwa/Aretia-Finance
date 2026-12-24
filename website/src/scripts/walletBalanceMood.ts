/**
 * Phones: the avatar's face and a small trend line follow the wallet's value. Each time the value is shown it is noted on this
 * device (at most one note every five minutes, kept for a week, per wallet; nothing is sent anywhere). Compared with a day ago, or
 * with the oldest note when there is less than a day of notes, a rise makes the face grin and a fall makes it frown; the line between
 * the value and Deposit draws the notes of the last day in green or red, with the change beside it. A hidden value (the eye) is not
 * noted and shows no change.
 */
import { createMoodFace, poseFor } from './walletMoodFace';

export interface Sample {
  at: number;
  usd: number;
}
export type Mood = 'up' | 'down' | 'flat';

const TREND_STORE = 'aretia-balance-trend-v1';
export const SAMPLE_EVERY_MS = 5 * 60_000;
export const KEEP_MS = 7 * 86_400_000;
export const WINDOW_MS = 86_400_000;
/** A change smaller than this (in percent) is no change: the face stays as it is. */
export const MOOD_PCT = 0.5;
const MAX_SAMPLES = 2016;

export const FACES: Record<Mood, string> = { up: '\u{1F604}', down: '\u{1F61F}', flat: '\u{1F60A}' };

/** "$1,234.56" -> 1234.56; a hidden or missing value -> null. Pure. */
export function parseUsd(text: string | null | undefined): number | null {
  const t = (text ?? '').trim();
  if (!/^\$\s?[\d,]+(\.\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** The notes with `usd` added at `now`: one every SAMPLE_EVERY_MS (a newer one replaces the last within that time), a week kept. Pure. */
export function addSample(samples: readonly Sample[], usd: number, now: number): Sample[] {
  const kept = samples.filter((s) => now - s.at <= KEEP_MS && s.at <= now);
  const last = kept[kept.length - 1];
  if (last && now - last.at < SAMPLE_EVERY_MS) kept[kept.length - 1] = { at: last.at, usd };
  else kept.push({ at: now, usd });
  return kept.slice(-MAX_SAMPLES);
}

export interface Trend {
  mood: Mood;
  changePct: number | null;
  changeUsd: number | null;
  /** The notes of the window, oldest first, for the line. */
  points: Sample[];
}

/** How the value moved over the last day (or since the oldest note, if newer). Pure. */
export function trendOf(samples: readonly Sample[], now: number, windowMs = WINDOW_MS): Trend {
  const points = samples.filter((s) => now - s.at <= windowMs);
  const base = points[0];
  const last = points[points.length - 1];
  if (!base || !last || points.length < 2 || base.usd <= 0) return { mood: 'flat', changePct: null, changeUsd: null, points };
  const changeUsd = last.usd - base.usd;
  const changePct = (changeUsd / base.usd) * 100;
  return { mood: changePct >= MOOD_PCT ? 'up' : changePct <= -MOOD_PCT ? 'down' : 'flat', changePct, changeUsd, points };
}

/** The line's points in a `w` by `h` box, as an SVG points string. Pure. */
export function linePoints(points: readonly Sample[], w: number, h: number, pad = 2): string {
  if (points.length < 2) return '';
  const t0 = points[0]!.at;
  const t1 = points[points.length - 1]!.at;
  const lo = Math.min(...points.map((p) => p.usd));
  const hi = Math.max(...points.map((p) => p.usd));
  const x = (t: number): number => (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * w);
  const y = (v: number): number => (hi === lo ? h / 2 : pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2));
  return points.map((p) => `${x(p.at).toFixed(1)},${y(p.usd).toFixed(1)}`).join(' ');
}

type Store = Record<string, Sample[]>;
function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(TREND_STORE) ?? '{}') as unknown;
    if (!v || typeof v !== 'object') return {};
    const out: Store = {};
    for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(list)) out[k] = list.filter((s): s is Sample => !!s && typeof (s as Sample).at === 'number' && typeof (s as Sample).usd === 'number');
    }
    return out;
  } catch {
    return {};
  }
}
function write(s: Store): void {
  try {
    localStorage.setItem(TREND_STORE, JSON.stringify(s));
  } catch {
    // storage full or blocked: the trend simply starts again next time
  }
}

let mood: Mood = 'flat';
/** The last change in percent, which sets how big the face's moves are. */
let lastPct = 0;

/** How big the face's moves are for a change of `pct` percent: 0.7 for none, up to 1.8 for a 10% move or more. Pure. */
export function moveSize(pct: number): number {
  return Math.round((0.7 + Math.min(Math.abs(pct), 10) * 0.11) * 100) / 100;
}
/** The face for the wallet's current mood (the sidebar's avatar uses it). */
export const moodFace = (): string => FACES[mood];
export const currentMood = (): Mood => mood;

const SVG = 'http://www.w3.org/2000/svg';

export function initBalanceMood(): void {
  // Phones and computers both show it (computers since 2026-12-07, beside the search box); in-between widths hide it in CSS.
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  const total = document.querySelector<HTMLElement>('[data-total]');
  const box = document.querySelector<HTMLElement>('.nav-balance');
  if (!root || !total || !box || box.querySelector('.nav-trend')) return;

  const W = 64;
  const H = 22;
  const trendEl = document.createElement('button');
  trendEl.type = 'button';
  trendEl.className = 'nav-trend';
  trendEl.hidden = true;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.setAttribute('aria-hidden', 'true');
  // Stretches to the dropdown's width on computers (walletTopNav.ts moves it there).
  svg.setAttribute('preserveAspectRatio', 'none');
  const area = document.createElementNS(SVG, 'polygon');
  area.setAttribute('class', 'nav-trend__area');
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('class', 'nav-trend__line');
  svg.append(area, line);
  const pct = document.createElement('small');
  pct.className = 'nav-trend__pct';
  trendEl.append(svg, pct);
  trendEl.addEventListener('click', () => {
    location.hash = '#/dashboard';
  });
  const value = box.querySelector('.nav-balance__value');
  if (value) value.after(trendEl);
  else box.prepend(trendEl);
  // Computers: Aretia's animated face just before the value, reacting to how far the value moved (walletMoodFace.ts).
  const moodFace = createMoodFace();
  const face = moodFace.el;
  face.classList.add('nav-balance__face');
  // Not shown beside the balance (owner 2026-12-16); kept off the page.
  void face;

  const setFace = (m: Mood): void => {
    const changed = m !== mood;
    mood = m;
    document.documentElement.dataset.mood = m;
    for (const e of document.querySelectorAll<HTMLElement>('.wsb-emoji')) {
      // The icon stays (no emoji face, owner 2026-12-24); only its little movement follows the mood.
      if (changed) {
        e.classList.remove('is-changing');
        void e.offsetWidth;
        e.classList.add('is-changing');
      }
    }
  };

  let faceUsd: number | null = null;
  let faceChange: number | null = null;
  let depositHover = false;
  const refreshFace = (): void =>
    moodFace.set(
      poseFor({
        connected: root.dataset.connected === 'true',
        loading: faceUsd === null,
        hidden: document.documentElement.hasAttribute('data-hide-balance'),
        usd: faceUsd,
        changePct: faceChange,
        depositHover,
      }),
    );
  document.addEventListener('pointerover', (e) => {
    const on = !!(e.target as Element | null)?.closest?.('.nav-balance__deposit');
    if (on !== depositHover) {
      depositHover = on;
      refreshFace();
    }
  });
  new MutationObserver(refreshFace).observe(document.documentElement, { attributes: true, attributeFilter: ['data-hide-balance'] });
  const updateTrend = (): void => {
    // A Solana wallet, or an Ethereum-style one connected on its own (MetaMask without Phantom), both keep a trend.
    const address = document.querySelector('[data-address]')?.textContent?.trim() || (root.dataset.evmAccount ? `evm:${root.dataset.evmAccount}` : '');
    const usd = parseUsd(total.textContent);
    faceUsd = usd;
    faceChange = null;
    if (root.dataset.connected !== 'true' || !address) {
      trendEl.hidden = true;
      return setFace('flat');
    }
    const store = read();
    let samples = store[address] ?? [];
    const now = Date.now();
    // The total kept from last time is on screen while the fresh one is read: it is not a new reading, so it is not noted.
    if (usd !== null && !('balanceKept' in root.dataset)) {
      samples = addSample(samples, usd, now);
      store[address] = samples;
      write(store);
    }
    const t = trendOf(samples, now);
    lastPct = t.changePct ?? 0;
    setFace(t.mood);
    faceChange = t.points.length >= 2 ? t.changePct : null;

    if (t.points.length < 2 || usd === null) {
      trendEl.hidden = true;
      return;
    }
    const pts = linePoints(t.points, W, H);
    line.setAttribute('points', pts);
    area.setAttribute('points', `0,${H} ${pts} ${W},${H}`);
    trendEl.hidden = false;
    trendEl.dataset.mood = t.mood;
    const p = t.changePct ?? 0;
    pct.textContent = `${p > 0 ? '+' : ''}${Math.abs(p) >= 10 ? p.toFixed(0) : p.toFixed(1)}%`;
    const since = Date.now() - t.points[0]!.at >= WINDOW_MS - SAMPLE_EVERY_MS ? 'in the last day' : 'since it was first noted here';
    trendEl.setAttribute('aria-label', `Your wallet's value is ${p >= 0 ? 'up' : 'down'} ${Math.abs(p).toFixed(1)}% ${since}`);
    trendEl.title = trendEl.getAttribute('aria-label') ?? '';
  };

  const update = (): void => {
    updateTrend();
    refreshFace();
  };
  new MutationObserver(update).observe(total, { childList: true, characterData: true, subtree: true });
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ['data-connected', 'data-evm-account'] });

  // Each move to another page, the face moves too, in its mood: a jump and a spin when the value is up, a shake of the head when it
  // is down, a wiggle when it is level; the bigger the change, the bigger the move.
  let navTimer = 0;
  const playNav = (): void => {
    window.clearTimeout(navTimer);
    for (const e of document.querySelectorAll<HTMLElement>('.wsb-avatar .wsb-emoji')) {
      e.style.setProperty('--mag', String(moveSize(lastPct)));
      e.classList.remove('is-nav');
      void e.offsetWidth;
      e.classList.add('is-nav');
    }
    navTimer = window.setTimeout(() => document.querySelectorAll('.wsb-emoji.is-nav').forEach((e) => e.classList.remove('is-nav')), 950);
  };
  let lastView = root.dataset.view;
  new MutationObserver(() => {
    if (root.dataset.view === lastView) return;
    lastView = root.dataset.view;
    playNav();
  }).observe(root, { attributes: true, attributeFilter: ['data-view'] });
  update();
}
