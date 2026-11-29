/**
 * Phones, Markets: the bottom bar and the round search button slide away while the list is scrolled down (swiping up), so the
 * tokens get the whole screen, and come back as soon as it is scrolled up a little, or reaches the top. The list scrolls inside its
 * own box, so scrolling anywhere on the page is followed. Other pages keep the bar in place.
 */

/** Pixels of scrolling in one direction before the bar moves, so a small wobble does not make it flicker. */
export const HIDE_AFTER = 24;

/**
 * The bar's next state after scrolling from `from` to `to` (scroll positions), given how far the scroll has gone in its current
 * direction (`run`). Pure. Near the top the bar always shows.
 */
export function nextBar(hidden: boolean, from: number, to: number, run: number): { hidden: boolean; run: number } {
  if (to <= 8) return { hidden: false, run: 0 };
  const d = to - from;
  if (d === 0) return { hidden, run };
  const sameWay = (d > 0 && run >= 0) || (d < 0 && run <= 0);
  const r = sameWay ? run + d : d;
  if (r > HIDE_AFTER) return { hidden: true, run: r };
  if (r < -HIDE_AFTER) return { hidden: false, run: r };
  return { hidden, run: r };
}

export function initBarHide(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!root) return;
  const html = document.documentElement;
  const last = new WeakMap<object, number>();
  let hidden = false;
  let run = 0;
  const set = (h: boolean): void => {
    if (h === hidden) return;
    hidden = h;
    html.classList.toggle('is-bar-hidden', h);
  };
  const onMarkets = (): boolean => root.dataset.view === 'swings' && !root.querySelector('.wapp-tp:not([hidden])') && !root.hasAttribute('data-more-open');
  document.addEventListener(
    'scroll',
    (e) => {
      if (!onMarkets()) return set(false);
      const t = e.target;
      const el = t === document || t === document.documentElement || t === document.body ? null : (t as HTMLElement);
      const key: object = el ?? document;
      const y = el ? el.scrollTop : window.scrollY;
      const before = last.get(key) ?? y;
      last.set(key, y);
      const n = nextBar(hidden, before, y, run);
      run = n.run;
      set(n.hidden);
    },
    { capture: true, passive: true },
  );
  // A new page, or the sheet opening, always brings the bar back.
  window.addEventListener('hashchange', () => {
    run = 0;
    set(false);
  });
  new MutationObserver(() => {
    if (!onMarkets()) set(false);
  }).observe(root, { attributes: true, attributeFilter: ['data-view', 'data-more-open'] });
}
