/**
 * Phones: tapping the bottom-bar tab you are already on works as in phone apps. It first closes an open token page (back to the list),
 * and otherwise brings the page smoothly back to its top, scrolling every box that is scrolled down.
 */
export function initTabRetap(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!root) return;
  root.addEventListener(
    'click',
    (e) => {
      const tab = (e.target as HTMLElement | null)?.closest<HTMLElement>('.wapp__nav [data-nav]');
      if (!tab || tab.getAttribute('aria-current') !== 'page' || root.hasAttribute('data-more-open')) return;
      const back = root.querySelector<HTMLButtonElement>('.wapp-tp:not([hidden]) .wapp-tp__back');
      if (back) {
        back.click();
        return;
      }
      const smooth: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      window.scrollTo({ top: 0, behavior: smooth });
      for (const n of root.querySelectorAll<HTMLElement>('.wapp-bd__list, .wapp__main, .wapp-mt__main')) if (n.scrollTop > 0) n.scrollTo({ top: 0, behavior: smooth });
    },
    true,
  );
}
