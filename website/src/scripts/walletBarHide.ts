/**
 * Phones, Markets (every network or one): while the list is scrolled down (swiping up) the bottom bar, the round search button, the
 * site bar (balance and Deposit), the network logos and the island slide away so the tokens get the whole screen; all of it comes
 * back the moment the list is scrolled up (swiping down), or reaches the top. The list scrolls inside its
 * own box, so scrolling anywhere on the page is followed. Other pages keep the bar in place.
 */

/** Pixels scrolled down before the bars hide, so a small wobble does not make them flicker. */
export const HIDE_AFTER = 24;
/** Pixels scrolled up before they come back: at once. */
export const SHOW_AFTER = 4;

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
  if (r < -SHOW_AFTER) return { hidden: false, run: r };
  return { hidden, run: r };
}

/**
 * The parts that fold away. Each is given its real height (--fold-h) just before it folds, so the fold runs over exactly that
 * height: with a generous fixed cap instead, most of the animation was spent shrinking space that was never there, which felt like
 * a lag before anything moved.
 */
export const FOLDS = [
  ".wapp[data-view='swings'] > .wapp__rail",
  ".wapp[data-view='swings'] > .wapp-island",
  ".wapp[data-view='swings'] .wapp-mt__bar",
  ".wapp[data-view='swings'] .wapp-mt__card > :not(.wapp-mt__main)",
  ".wapp[data-view='swings'] .wapp-bd__head",
].join(', ');

export function initBarHide(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!root) return;
  const html = document.documentElement;
  const last = new WeakMap<object, number>();
  let hidden = false;
  let run = 0;
  let release = 0;
  const set = (h: boolean): void => {
    if (h === hidden) return;
    hidden = h;
    window.clearTimeout(release);
    if (h) {
      // Read every height first, then write, so the page is laid out once.
      const parts = [...document.querySelectorAll<HTMLElement>(FOLDS)];
      const heights = parts.map((p) => p.offsetHeight);
      // Setting the height must not itself animate (from the old cap down to the real height), or the fold would still start
      // with a stretch where nothing moves: it is set with animation off, taken by the page, and animation is turned back on.
      parts.forEach((p, i) => {
        p.style.transition = 'none';
        p.style.setProperty('--fold-h', `${heights[i]}px`);
      });
      void document.body.offsetHeight;
      parts.forEach((p) => (p.style.transition = ''));
    } else {
      // Once open again the cap is lifted, so a part that grows (a new note) is never cut off.
      release = window.setTimeout(() => document.querySelectorAll<HTMLElement>(FOLDS).forEach((p) => p.style.removeProperty('--fold-h')), 320);
    }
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
