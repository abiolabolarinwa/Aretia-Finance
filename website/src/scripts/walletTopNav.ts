/**
 * Computers (1081px and wider): the wallet's sections across the top bar instead of a sidebar, after the logo:
 * Discover, Perps, Pay, Launch, Launch Box, GiftCard and More (Watchlist, Invite friends, Transactions, Settings, Lock wallet).
 * Each link presses the sidebar's own button, so routing stays in one place; the sidebar itself is hidden by CSS on computers.
 */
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
  links.append(more);
  nav.append(logo, links);
  // The open section is underlined; More is marked when one of its sections is open.
  const mark = (): void => {
    const page = root.dataset.page ?? '';
    for (const { key, b } of items) b.classList.toggle('is-on', key === page);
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
