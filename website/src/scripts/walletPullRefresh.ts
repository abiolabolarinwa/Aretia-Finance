/**
 * Phones and the app: pull the page down from the very top and let go to load it again, as in phone apps. A round indicator follows
 * the finger and turns once it has gone far enough; nothing is written. It only starts when the page, and any list the finger is on,
 * is already scrolled to the top, and never for a sideways move (token cards swipe sideways).
 */
export const PULL_AT = 80;
const RETURN_KEY = 'aretia.pull-return';

/** Where the person was when they pulled to refresh: the page, the network and list chosen on Markets, the Pay tab, and how far down. */
export interface PullPlace {
  path: string;
  scrollY: number;
  listTop: number;
  chain: string | null;
  kind: string | null;
  pay: string | null;
}

/** Reads a saved place: the current object, or the older plain path. Pure. */
export function parsePlace(raw: string | null): PullPlace | null {
  if (!raw) return null;
  if (raw.startsWith('/')) return { path: raw, scrollY: 0, listTop: 0, chain: null, kind: null, pay: null };
  try {
    const v = JSON.parse(raw) as Partial<PullPlace>;
    if (typeof v.path !== 'string') return null;
    const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
    const str = (s: unknown): string | null => (typeof s === 'string' && s.length > 0 && s.length < 80 ? s : null);
    return { path: v.path, scrollY: num(v.scrollY), listTop: num(v.listTop), chain: str(v.chain), kind: str(v.kind), pay: str(v.pay) };
  } catch {
    return null;
  }
}

const LIST = '.wapp-bd__list';

function currentPlace(): PullPlace {
  const q = <T extends HTMLElement>(s: string): T | null => document.querySelector<T>(s);
  return {
    path: `${location.pathname}${location.hash}`,
    scrollY: Math.round(window.scrollY),
    listTop: Math.round(q(LIST)?.scrollTop ?? 0),
    chain: q('[data-rail] .wapp__netbtn[aria-pressed="true"]')?.getAttribute('aria-label') ?? null,
    kind: q('.wapp-mt__bar [data-kind][aria-pressed="true"]')?.dataset.kind ?? null,
    pay: q('[data-pay-tab][aria-selected="true"]')?.dataset.payTab ?? null,
  };
}

/** Puts the choices and the scroll back, trying for a few seconds while the page and its list load. */
function putBack(p: PullPlace): void {
  let tries = 0;
  let chainDone = !p.chain;
  let kindDone = !p.kind;
  let payDone = !p.pay;
  let scrollDone = p.scrollY === 0 && p.listTop === 0;
  const step = (): void => {
    tries++;
    if (!chainDone) {
      const b = [...document.querySelectorAll<HTMLElement>('[data-rail] .wapp__netbtn')].find((x) => x.getAttribute('aria-label') === p.chain);
      if (b) {
        if (b.getAttribute('aria-pressed') !== 'true') b.click();
        chainDone = true;
      }
    }
    if (chainDone && !kindDone) {
      const b = document.querySelector<HTMLElement>(`.wapp-mt__bar [data-kind="${CSS.escape(p.kind!)}"]`);
      if (b) {
        if (b.getAttribute('aria-pressed') !== 'true') b.click();
        kindDone = true;
      }
    }
    if (!payDone) {
      const b = document.querySelector<HTMLElement>(`[data-pay-tab="${CSS.escape(p.pay!)}"]`);
      if (b) {
        if (b.getAttribute('aria-selected') !== 'true') b.click();
        payDone = true;
      }
    }
    if (chainDone && kindDone && !scrollDone) {
      const list = document.querySelector<HTMLElement>(LIST);
      const listReady = !p.listTop || (list && list.scrollHeight - list.clientHeight >= p.listTop);
      const pageReady = !p.scrollY || document.documentElement.scrollHeight - window.innerHeight >= p.scrollY;
      if (listReady && pageReady) {
        if (p.listTop && list) list.scrollTop = p.listTop;
        if (p.scrollY) window.scrollTo(0, p.scrollY);
        scrollDone = true;
      }
    }
    if ((!chainDone || !kindDone || !payDone || !scrollDone) && tries < 40) window.setTimeout(step, 200);
  };
  window.setTimeout(step, 150);
}

/** After a pull-to-refresh reload: back to the page (and token) that was open, then to the same choices and scroll position. */
export function restorePullReturn(): void {
  try {
    const p = parsePlace(sessionStorage.getItem(RETURN_KEY));
    if (!p) return;
    sessionStorage.removeItem(RETURN_KEY);
    if (p.path.startsWith('/wallet') && `${location.pathname}${location.hash}` !== p.path) history.replaceState(null, '', p.path);
    putBack(p);
  } catch {
    // Storage blocked: the page opens as it would.
  }
}

function reloadHere(): void {
  // Offline: reloading would leave the page for the app's "can't connect" screen. Keep the page; the offline bar says it reconnects.
  if (navigator.onLine === false) {
    window.dispatchEvent(new Event('offline'));
    document.querySelector('.wapp-pull')?.classList.remove('is-loading', 'is-ready');
    const dot = document.querySelector<HTMLElement>('.wapp-pull');
    if (dot) {
      dot.style.transform = '';
      dot.style.opacity = '';
    }
    return;
  }
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(currentPlace()));
  } catch {
    // Storage blocked: reload anyway.
  }
  window.location.reload();
}

/** How far the indicator moves for a pull of `dy` pixels: it follows the finger, then slows down, like a rubber band. */
/**
 * How far the indicator moves for a finger pulled `dy` pixels: half as far, so a reload takes a deliberate pull of about 160 pixels
 * (owner, 2026-12-11: the old one-to-one 80 pixels reloaded by accident), and it slows further past that point. Pure.
 */
export function pullDistance(dy: number): number {
  if (dy <= 0) return 0;
  const raw = PULL_AT / RESIST;
  return dy < raw ? dy * RESIST : PULL_AT + (dy - raw) * 0.15;
}
/** The indicator moves this share of the finger's travel. */
export const RESIST = 0.5;

function scrolledTop(start: EventTarget | null): boolean {
  if (window.scrollY > 0) return false;
  for (let n = start instanceof Element ? start : null; n && n !== document.body; n = n.parentElement) {
    if (n.scrollTop > 0) return false;
  }
  return true;
}

export function initPullRefresh(reload: () => void = reloadHere): void {
  if (!window.matchMedia('(max-width: 720px)').matches || document.querySelector('.wapp-pull')) return;
  const dot = document.createElement('div');
  dot.className = 'wapp-pull';
  dot.setAttribute('aria-hidden', 'true');
  document.body.append(dot);
  let startY = 0;
  let startX = 0;
  let dy = 0;
  let active = false;
  // A fling that has just carried the page back to the top is not a pull: wait until the page has been still for a moment.
  let lastScroll = 0;
  window.addEventListener('scroll', () => (lastScroll = Date.now()), { passive: true });
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    // Not while a dialog, sheet or the search box is open.
    if (!t || e.touches.length > 1 || document.querySelector('dialog[open], .wapp[data-more-open]') || document.documentElement.classList.contains('is-searching') || !scrolledTop(e.target) || Date.now() - lastScroll < 400) return;
    startY = t.clientY;
    startX = t.clientX;
    dy = 0;
    active = true;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (!active || !t) return;
    const my = t.clientY - startY;
    if (my <= 0 || Math.abs(t.clientX - startX) > my) {
      if (dy === 0) active = false;
      // Pulled and then pushed back up: no reload.
      dy = Math.max(0, my);
    } else dy = my;
    const d = pullDistance(dy);
    dot.style.transform = `translate(-50%, ${d - 48}px) rotate(${d * 3}deg)`;
    dot.style.opacity = String(Math.min(1, d / PULL_AT));
    dot.classList.toggle('is-ready', d >= PULL_AT);
  }, { passive: true });
  const end = (): void => {
    if (!active) return;
    active = false;
    if (pullDistance(dy) >= PULL_AT) {
      dot.classList.add('is-loading');
      dot.style.transform = `translate(-50%, ${PULL_AT - 40}px)`;
      reload();
      return;
    }
    dot.style.transform = '';
    dot.style.opacity = '';
    dot.classList.remove('is-ready');
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
}
