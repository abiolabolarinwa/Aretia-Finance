/**
 * Search as a page of its own in the app (owner, 2026-12-12): the search box at the top, and under it the tokens most worth knowing
 * (the best-known coins with live prices and Buy, walletPopular.ts). The page borrows the one search box the wallet has
 * ([data-wapp-search], walletSearch.ts) while it is open and puts it back where it was when the page is left.
 */
import { popularList } from './walletPopular';

let home: { parent: Node; next: Node | null } | null = null;

export function showSearchPage(root: HTMLElement): void {
  const search = document.querySelector<HTMLElement>('[data-wapp-search]');
  root.replaceChildren();
  const head = document.createElement('header');
  head.className = 'wsp__head';
  const title = document.createElement('h1');
  title.className = 'wsp__title';
  title.textContent = 'Search';
  head.append(title);
  const slot = document.createElement('div');
  slot.className = 'wsp__box';
  const top = document.createElement('h2');
  top.className = 'wsp__h';
  top.textContent = 'Top tokens';
  root.append(head, slot, top, popularList());
  if (search) {
    if (!root.contains(search.parentElement)) home = { parent: search.parentElement!, next: search.nextSibling };
    slot.append(search);
    document.documentElement.classList.add('on-search-page');
    window.setTimeout(() => search.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }), 60);
  }
}

/** Leaving the page: the search box goes back to its usual place. */
export function hideSearchPage(): void {
  document.documentElement.classList.remove('on-search-page');
  const search = document.querySelector<HTMLElement>('.wsp__box [data-wapp-search]');
  if (search && home?.parent.isConnected) home.parent.insertBefore(search, home.next && home.next.parentNode === home.parent ? home.next : null);
  home = null;
}
