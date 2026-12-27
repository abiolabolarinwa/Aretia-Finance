/**
 * Computers (1081px and wider): the wallet's sections across the top bar instead of a sidebar, after the logo:
 * Discover, Perps, Pay, Launch, Launch Box, GiftCard and More (Watchlist, Invite friends, Transactions, Settings, Lock wallet).
 * Each link presses the sidebar's own button, so routing stays in one place; the sidebar itself is hidden by CSS on computers.
 */
import { onLaunchedToken } from './walletRoute';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const MAIN: [string, string][] = [
  ['swings', 'Discover'],
  ['perps', 'Perps'],
  ['social', 'Social'],
  ['send', 'Pay'],
  ['launch', 'Launch'],
  ['launchbox', 'Launch Box'],
  ['giftcard', 'GiftCard'],
];
const MORE: [string, string][] = [
  ['favourites', 'Watchlist'],
  ['referrals', 'Invite friends'],
  ['activity', 'Transactions'],
  ['settings', 'Settings'],
];

export function initTopNav(): void {
  const bar = document.querySelector<HTMLElement>('header.nav .nav__bar');
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!bar || !root) return;
  const sideBtn = (key: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`#wapp-nav [data-nav="${key}"]`);
  const nav = el('nav', 'wtn');
  nav.setAttribute('aria-label', 'Wallet sections');
  const logo = el('a', 'wtn__logo');
  logo.href = '/wallet';
  logo.setAttribute('aria-label', 'Aretia Finance');
  logo.innerHTML = '<img src="/assets/logo-mark.png" width="30" height="30" alt="" />';
  logo.addEventListener('click', (e) => {
    const home = sideBtn('dashboard');
    if (home) {
      e.preventDefault();
      home.click();
    }
  });
  const links = el('div', 'wtn__links');
  const items: { key: string; b: HTMLButtonElement }[] = [];
  /** The sidebar button's own icon, copied, then the label. */
  const withIcon = (b: HTMLButtonElement, from: Element | null, label: string): void => {
    const svg = from?.querySelector('svg');
    b.textContent = '';
    if (svg) b.append(svg.cloneNode(true));
    b.append(el('span', '', label));
  };
  for (const [key, label] of MAIN) {
    if (!sideBtn(key)) continue;
    const b = el('button', 'wtn__link', label);
    withIcon(b, sideBtn(key), label);
    b.type = 'button';
    b.addEventListener('click', () => sideBtn(key)?.click());
    links.append(b);
    items.push({ key, b });
  }
  const more = el('div', 'wtn__more');
  const moreBtn = el('button', 'wtn__link wtn__morebtn', 'More');
  moreBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg><span>More</span>';
  moreBtn.type = 'button';
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.setAttribute('aria-expanded', 'false');
  const menu = el('div', 'wtn__menu');
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  const setOpen = (on: boolean): void => {
    menu.hidden = !on;
    moreBtn.setAttribute('aria-expanded', String(on));
  };
  const moreKeys: string[] = [];
  for (const [key, label] of MORE) {
    if (!sideBtn(key)) continue;
    const b = el('button', 'wtn__item', label);
    withIcon(b, sideBtn(key), label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => {
      setOpen(false);
      sideBtn(key)?.click();
    });
    menu.append(b);
    moreKeys.push(key);
  }
  // The invite link copied straight from More (owner 2026-12-16), under "Invite friends", which opens the full page.
  const copyInvite = el('button', 'wtn__item wtn__item--invite');
  copyInvite.type = 'button';
  copyInvite.setAttribute('role', 'menuitem');
  const inviteIcon = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
  const paintInvite = (text: string): void => {
    copyInvite.innerHTML = `${inviteIcon}<span>${text}</span>`;
  };
  paintInvite('Copy my invite link');
  copyInvite.addEventListener('click', (e) => {
    e.stopPropagation();
    const address = document.querySelector<HTMLElement>('[data-address]')?.textContent?.trim() ?? '';
    if (!address || root.dataset.connected !== 'true') {
      setOpen(false);
      sideBtn('referrals')?.click();
      return;
    }
    const link = `${location.origin}/?ref=${encodeURIComponent(address)}`;
    void navigator.clipboard
      .writeText(link)
      .then(() => paintInvite('Invite link copied'))
      .catch(() => paintInvite('Could not copy: open Invite friends'))
      .finally(() => window.setTimeout(() => paintInvite('Copy my invite link'), 2000));
  });
  const inviteBtn = [...menu.children].find((c) => c.textContent?.includes('Invite friends'));
  if (inviteBtn) inviteBtn.after(copyInvite);
  else menu.append(copyInvite);
  const icon = (d: string): string => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  // Create Your Own Token (owner 2026-12-20): opens Launch, with Launch's own icon.
  if (sideBtn('launch')) {
    const create = el('button', 'wtn__item');
    withIcon(create, sideBtn('launch'), 'Create Your Own Token');
    create.type = 'button';
    create.setAttribute('role', 'menuitem');
    create.addEventListener('click', () => {
      setOpen(false);
      sideBtn('launch')?.click();
    });
    menu.append(create);
  }
  // Promote your token, Privacy policy and Terms of use (owner 2026-12-17), each with an icon (owner 2026-12-20).
  const promote = el('button', 'wtn__item');
  promote.innerHTML = `${icon('M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13')}<span>Promote your token</span>`;
  promote.type = 'button';
  promote.setAttribute('role', 'menuitem');
  promote.addEventListener('click', () => {
    setOpen(false);
    void import('./walletPromote').then((p) => p.openPromote('featured'));
  });
  menu.append(promote);
  const SHIELD = 'M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z';
  const PAGE = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
  for (const [href, label, d] of [['/privacy', 'Privacy policy', SHIELD], ['/terms', 'Terms of use', PAGE]] as const) {
    const a = el('a', 'wtn__item');
    a.href = href;
    a.innerHTML = `${icon(d)}<span>${label}</span>`;
    a.setAttribute('role', 'menuitem');
    menu.append(a);
  }
  document.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement | null)?.closest?.('[data-promote-link]')) return;
    e.preventDefault();
    void import('./walletPromote').then((p) => p.openPromote('featured'));
  });
  const here = new URL(location.href);
  if (here.searchParams.get('promote') === '1') {
    here.searchParams.delete('promote');
    history.replaceState(history.state, '', here.pathname + here.search + here.hash);
    void import('./walletPromote').then((p) => p.openPromote('featured'));
  }
  // Lock wallet has nowhere else to live once the sidebar is hidden.
  const lock = document.querySelector<HTMLButtonElement>('.wapp__side [data-lock]');
  if (lock) {
    const b = el('button', 'wtn__item wtn__item--lock', 'Lock wallet');
    withIcon(b, lock, 'Lock wallet');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => {
      setOpen(false);
      lock.click();
    });
    menu.append(b);
  }
  // Appearance lives in More (owner 2026-12-15): one item that flips dark and light through the page's own theme button.
  const themeBtn = document.querySelector<HTMLButtonElement>('header.nav .theme-toggle');
  if (themeBtn) {
    const b = el('button', 'wtn__item wtn__item--theme');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    const paintTheme = (): void => {
      const dark = document.documentElement.dataset.theme === 'dark' || themeBtn.getAttribute('aria-pressed') === 'true';
      b.innerHTML = dark
        ? '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><span>Light mode</span>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg><span>Dark mode</span>';
    };
    b.addEventListener('click', () => {
      themeBtn.click();
      setTimeout(paintTheme, 30);
    });
    paintTheme();
    menu.append(b);
  }
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(menu.hidden === true);
  });
  document.addEventListener('click', (e) => {
    if (!more.contains(e.target as Node)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
  });
  more.append(moreBtn, menu);
  nav.append(logo, links);
  // More sits at the right, beside Assets, where the appearance button was (owner 2026-12-15).
  more.classList.add('wtn__more--right');
  if (themeBtn) {
    themeBtn.hidden = true;
    themeBtn.after(more);
  } else bar.append(more);
  // The open section is underlined; More is marked when one of its sections is open.
  const mark = (): void => {
    const page = root.dataset.page ?? '';
    for (const { key, b } of items) b.classList.toggle('is-on', key === (onLaunchedToken() ? 'launchbox' : page));
    moreBtn.classList.toggle('is-on', moreKeys.includes(page));
  };
  mark();
  new MutationObserver(mark).observe(root, { attributes: true, attributeFilter: ['data-page'] });
  bar.prepend(nav);
  // The network buttons (Discover and Swap) move from their own column into this bar, beside search.
  const rail = document.querySelector<HTMLElement>('.wapp__rail[data-rail]');
  if (rail) bar.append(rail);
  document.documentElement.classList.add('has-topnav');
  // The Assets button shows the balance itself; pointing at it opens the list with the balance's trend line at the top.
  const follow = (): void => {
    const btn = bar.querySelector<HTMLElement>('.nav-assets__btn');
    const value = bar.querySelector<HTMLElement>('.nav-balance__value');
    const panel = bar.querySelector<HTMLElement>('.nav-assets__panel');
    const trend = bar.querySelector<HTMLElement>('.nav-balance .nav-trend');
    if (btn && value) {
      const t = (value.textContent ?? '').trim();
      // The bar already shows the value beside the logo; the button just says Assets, as on big exchanges.
      void t;
      if (btn.textContent !== 'Assets') btn.textContent = 'Assets';
    }
    // The trend line stays in the bar: at the top of the Assets panel it showed half cut off above the overview card.
    void panel;
    void trend;
  };
  follow();
  // The island lives in Discover's stats bar on computers; on other pages it returns to this bar so it is never lost.
  let island: HTMLElement | null = document.querySelector<HTMLElement>('[data-wapp-island]');
  const homeIsland = (): void => {
    island = document.querySelector<HTMLElement>('[data-wapp-island]') ?? island;
    if (!island) return;
    // On Discover it belongs to the stats slot (which Discover rebuilds and moves): never pull it out while there.
    if (root.dataset.page === 'swings') {
      if (island.closest('[data-stats-island]')) return;
      const slot = document.querySelector<HTMLElement>('[data-stats-island]');
      if (slot) slot.append(island);
      return;
    }
    if (island.parentElement !== bar) bar.append(island);
  };
  new MutationObserver(homeIsland).observe(root, { attributes: true, attributeFilter: ['data-page'] });
  setInterval(homeIsland, 1500);
  new MutationObserver(follow).observe(bar, { childList: true, subtree: true, characterData: true });
}
