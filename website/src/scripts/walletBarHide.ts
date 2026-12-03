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

/** The list on Markets (one board on phones). */
const LIST = ".wapp[data-view='swings'] .wapp-bd--single .wapp-bd__list";
/** How far below the top of the screen (under the status bar) the list's top sits while the bars are away. */
export const HIDDEN_TOP_GAP = 6;
/** How long the slide takes, in milliseconds (wallet/index.astro uses the same). */
export const SLIDE_MS = 320;

/**
 * How far everything above the list slides up so the list's top lands just under the status bar: from where the list's top is now
 * (`listTop`) to `safeTop` plus a small gap. Never negative. Pure.
 */
export function foldShift(listTop: number, safeTop: number): number {
  return Math.max(0, Math.round(listTop - safeTop - HIDDEN_TOP_GAP));
}

/** The height of the phone's status bar area, read once from the page (env(safe-area-inset-top)). */
function safeTop(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top, 0px)';
  document.body.append(probe);
  const v = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return v;
}

export function initBarHide(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!root) return;
  const html = document.documentElement;
  const last = new WeakMap<object, number>();
  let hidden = false;
  let run = 0;
  let settle = 0;
  let top: number | null = null;
  /** The box whose scrolling last moved the bar (the list scrolls inside its own box). */
  let lastScroller: WeakRef<HTMLElement> | null = null;
  const set = (h: boolean): void => {
    if (h === hidden) return;
    hidden = h;
    window.clearTimeout(settle);
    if (h) {
      // Everything is measured and written before the slide starts, so nothing is laid out while it moves. The list is made tall
      // enough to reach the bottom of the screen once it has moved up (is-bar-tall); that change is below the screen and cannot be seen.
      const list = document.querySelector<HTMLElement>(LIST);
      if (list) {
        top ??= safeTop();
        html.style.setProperty('--fold-shift', `${foldShift(list.getBoundingClientRect().top, top)}px`);
      }
      html.classList.add('is-bar-tall');
    }
    html.classList.add('is-bar-moving');
    html.classList.toggle('is-bar-hidden', h);
    settle = window.setTimeout(() => {
      html.classList.remove('is-bar-moving');
      // Back in place: the list returns to its own height only now, so its bottom never shows a gap while it slides back down.
      if (!hidden) html.classList.remove('is-bar-tall');
    }, SLIDE_MS + 40);
  };
  // Perps shown in place on Markets sit in the same list region as the tokens (wapp-mt__main), so they hide the bars the same way.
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
      if (el && y > 0) lastScroller = new WeakRef(el);
      set(n.hidden);
    },
    { capture: true, passive: true },
  );
  // A new page, or the sheet opening, always brings the bar back.
  window.addEventListener('hashchange', () => {
    run = 0;
    set(false);
  });
  // Opening a token changes the address without a hashchange and keeps data-view, so the token page showing (its `hidden` going away)
  // is watched too. Left hidden, the page stayed slid up under the status bar and its Sell/Buy bar sat mid-screen, placed against the
  // moved list instead of the screen.
  new MutationObserver(() => {
    if (!onMarkets()) set(false);
  }).observe(root, { attributes: true, subtree: true, attributeFilter: ['data-view', 'data-more-open', 'hidden'] });
  window.addEventListener('popstate', () => {
    run = 0;
    set(false);
  });

  // The bar must never be stranded. It only came back on a scroll up, so it stayed away whenever there was nothing left to scroll:
  // the list redrawn shorter (a filter, Tokens / Perps / Stocks, a refresh), the scrolled box replaced, or the list already at its top.
  const show = (): void => {
    run = 0;
    set(false);
  };
  // 1. A finger pulling down anywhere brings it back, even where the page cannot scroll any further.
  let touchY: number | null = null;
  document.addEventListener('touchstart', (e) => void (touchY = e.touches[0]?.clientY ?? null), { passive: true });
  document.addEventListener(
    'touchmove',
    (e) => {
      const y = e.touches[0]?.clientY;
      if (hidden && touchY !== null && y !== undefined && y - touchY > 14) show();
    },
    { passive: true },
  );
  document.addEventListener('touchend', () => void (touchY = null), { passive: true });
  // 2. Whenever the list changes, the bar comes back if the box that was scrolled is gone, or nothing is scrolled down any more.
  const scrolledDown = (): boolean => {
    if (window.scrollY > 8) return true;
    const el = lastScroller?.deref();
    return !!el && el.isConnected && el.scrollTop > 8 && el.scrollHeight > el.clientHeight + 8;
  };
  let pending = 0;
  new MutationObserver(() => {
    if (!hidden || pending) return;
    pending = window.setTimeout(() => {
      pending = 0;
      if (hidden && !scrolledDown()) show();
    }, 250);
  }).observe(root, { childList: true, subtree: true });
  // 3. Coming back to the app, turning the phone, or the window changing size.
  document.addEventListener('visibilitychange', () => void (!document.hidden && show()));
  window.addEventListener('resize', () => void (hidden && !scrolledDown() && show()));
  window.addEventListener('pageshow', show);
}
