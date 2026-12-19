/**
 * Pull to refresh for the owner page (owner 2026-12-19): drag down from the top and let go to reload.
 * The Admin app is a WebView on the live site that keeps the old page until it is restarted; a reload takes the newest release.
 * Touch only, and only when the page is scrolled to the top, so normal scrolling is untouched.
 */

/** How far the finger must pull, in px after resistance, before letting go reloads. */
export const PULL_TRIGGER = 64;

/** Soft resistance: the further the pull, the less the indicator follows (rubber band). */
export function pullDistance(raw: number, limit = 200): number {
  if (raw <= 0) return 0;
  return (raw * limit * 0.55) / (limit + 0.55 * raw);
}

export function setupPullToRefresh(reload: () => void = () => location.reload()): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !('ontouchstart' in window)) return;
  const ind = document.createElement('div');
  ind.className = 'oa-ptr';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
  document.body.append(ind);

  let startY: number | null = null;
  let dist = 0;
  let busy = false;

  const draw = (d: number, animate: boolean) => {
    ind.style.transition = animate ? 'transform .3s cubic-bezier(.2,.8,.2,1), opacity .3s' : 'none';
    ind.style.transform = `translate(-50%, ${d - 48}px) rotate(${d * 3}deg)`;
    ind.style.opacity = String(Math.min(1, d / PULL_TRIGGER));
    ind.classList.toggle('is-ready', d >= PULL_TRIGGER);
  };

  window.addEventListener('touchstart', (e) => {
    if (busy || e.touches.length !== 1 || window.scrollY > 0) { startY = null; return; }
    startY = e.touches[0].clientY;
    dist = 0;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (startY === null || busy) return;
    const raw = e.touches[0].clientY - startY;
    if (raw <= 0 || window.scrollY > 0) { if (dist) draw(0, true); dist = 0; return; }
    dist = pullDistance(raw);
    draw(dist, false);
  }, { passive: true });

  const end = () => {
    if (startY === null || busy) return;
    startY = null;
    if (dist >= PULL_TRIGGER) {
      busy = true;
      ind.classList.add('is-loading');
      draw(PULL_TRIGGER, true);
      if (navigator.vibrate) navigator.vibrate(10);
      setTimeout(reload, 150);
    } else {
      draw(0, true);
    }
    dist = 0;
  };
  window.addEventListener('touchend', end, { passive: true });
  window.addEventListener('touchcancel', end, { passive: true });
}
