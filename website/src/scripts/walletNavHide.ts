/**
 * Phones, Discover: the bottom bar slides away while the finger swipes up (the page moving down) and comes back the moment it swipes
 * down, or the page reaches its top. Only the bottom bar moves; the site bar (emoji, balance, trend line, Deposit) stays. Nothing else
 * on the page is shifted, so the page scrolls exactly as Perps does. The direction rule is walletBarHide.ts's `nextBar`.
 */
import { nextBar } from './walletBarHide';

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
      const n = nextBar(hidden, before, y, run);
      run = n.run;
      set(n.hidden);
    },
    { capture: true, passive: true },
  );
  // A finger pulling down brings it back even where the page cannot scroll any further, so it can never stay away.
  let touchY: number | null = null;
  document.addEventListener('touchstart', (e) => void (touchY = e.touches[0]?.clientY ?? null), { passive: true });
  document.addEventListener('touchmove', (e) => {
    const y = e.touches[0]?.clientY;
    if (hidden && touchY !== null && y !== undefined && y - touchY > 14) show();
  }, { passive: true });
  document.addEventListener('touchend', () => void (touchY = null), { passive: true });
  window.addEventListener('hashchange', show);
  window.addEventListener('popstate', show);
  document.addEventListener('visibilitychange', () => void (!document.hidden && show()));
  new MutationObserver(() => {
    if (!onDiscover()) show();
  }).observe(root, { attributes: true, subtree: true, attributeFilter: ['data-view', 'data-more-open', 'hidden'] });
}
