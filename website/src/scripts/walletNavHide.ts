/**
 * Phones, Discover: the bottom bar slides away while the person reads on down the list (the finger swiping up, the page scrolling
 * down), so the tokens get the room, and comes straight back when they scroll back up (the finger swiping down). At the top of the page
 * it is always there. Only the bottom bar moves; the site bar (emoji, balance, trend line, Deposit) stays. As the owner asked, 2026-12-04
 * (this reverses the direction set on 2026-12-03).
 */

/** Pixels scrolled down before the bar hides, and up before it comes back, so a small wobble does not make it flicker. */
export const HIDE_AFTER = 24;
export const SHOW_AFTER = 8;

/** The bar's next state after the page scrolled from `from` to `to`, given how far it has gone in its current direction (`run`). Pure. */
export function nextNav(hidden: boolean, from: number, to: number, run: number): { hidden: boolean; run: number } {
  if (to <= 8) return { hidden: false, run: 0 };
  const d = to - from;
  if (d === 0) return { hidden, run };
  const sameWay = (d > 0 && run >= 0) || (d < 0 && run <= 0);
  const r = sameWay ? run + d : d;
  if (r > HIDE_AFTER) return { hidden: true, run: r };
  if (r < -SHOW_AFTER) return { hidden: false, run: r };
  return { hidden, run: r };
}

export function initNavHide(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!root) return;
  const html = document.documentElement;
  const last = new WeakMap<object, number>();
  let hidden = false;
  let run = 0;
  const onDiscover = (): boolean => root.dataset.view === 'swings' && !root.querySelector('.wapp-tp:not([hidden])') && !root.hasAttribute('data-more-open');
  const set = (h: boolean): void => {
    if (h === hidden) return;
    hidden = h;
    html.classList.toggle('is-nav-away', h);
  };
  const show = (): void => {
    run = 0;
    set(false);
  };
  document.addEventListener(
    'scroll',
    (e) => {
      if (!onDiscover()) return show();
      const t = e.target;
      const el = t === document || t === document.documentElement || t === document.body ? null : (t as HTMLElement);
      // A row that scrolls sideways (the network logos, the recent tokens) says nothing about up or down.
      if (el && el.scrollHeight <= el.clientHeight + 1) return;
      const key: object = el ?? document;
      const y = el ? el.scrollTop : window.scrollY;
      const before = last.get(key) ?? y;
      last.set(key, y);
      const n = nextNav(hidden, before, y, run);
      run = n.run;
      set(n.hidden);
    },
    { capture: true, passive: true },
  );
  // A finger swiping down brings it back even where the page cannot scroll any further (at the end of the list), so it can never stay away.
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
  window.addEventListener('hashchange', show);
  window.addEventListener('popstate', show);
  document.addEventListener('visibilitychange', () => void (!document.hidden && show()));
  new MutationObserver(() => {
    if (!onDiscover()) show();
  }).observe(root, { attributes: true, subtree: true, attributeFilter: ['data-view', 'data-more-open', 'hidden'] });
}
