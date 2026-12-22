/**
 * Phones: the site bar shows the connected wallet's value (the same figure as the dashboard's portfolio card) with a Deposit button,
 * or a Connect button before a wallet is connected. Search becomes a round button beside the bottom bar that opens the search box
 * over the page. Wider screens keep their bar as it was (see the max-width 720px rules in wallet/index.astro).
 */
import { CURRENCY_EVENT, currency, formatFiat, loadRates, parseUsd } from './walletCurrency';
import { ASSETS_EVENT, currentAssets, mergeUsdc, sortAssets } from './walletAssetsFeed';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** What the balance button says: the dashboard's total once it is known, a dash before. */
export function balanceText(total: string | null | undefined): string {
  const t = (total ?? '').trim();
  return t === '' || t === '—' ? '—' : t;
}

export function initTopBar(): void {
  const bar = document.querySelector<HTMLElement>('header.nav .nav__bar');
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!bar || !root || bar.querySelector('.nav-balance')) return;

  const box = el('div', 'nav-balance');
  const value = el('button', 'nav-balance__value', '—');
  value.type = 'button';
  value.title = 'Your wallet’s value: open Home';
  value.addEventListener('click', () => {
    location.hash = '#/dashboard';
  });
  const connect = el('button', 'nav-balance__btn', 'Connect');
  connect.type = 'button';
  connect.addEventListener('click', () => document.querySelector<HTMLElement>('[data-connect]')?.click());
  const deposit = el('button', 'nav-balance__btn nav-balance__deposit', 'Add funds');
  deposit.setAttribute('aria-label', 'Add funds');
  deposit.type = 'button';
  deposit.title = 'Receive crypto, or top up with a card or bank transfer';
  const openPay = (tab: 'receive' | 'ramp'): void => {
    location.hash = '#/send';
    // Pay opens on Send; Deposit means its Receive choice, Withdraw its Cash out choice.
    window.setTimeout(() => document.querySelector<HTMLElement>(`[data-pay-tab="${tab}"]`)?.click(), 60);
  };
  // Deposit asks how the money is coming in: crypto (an address per network), a card or PayPal, or an exchange.
  const openDepositSheet = (): void => void import('./walletDeposit').then((d) => d.openDeposit({ openPay }));
  deposit.addEventListener('click', openDepositSheet);
  // (the bar's own Deposit, on computers, is wired below once it exists)
  // Home's two buttons (phones).
  document.querySelector('[data-dash-deposit]')?.addEventListener('click', openDepositSheet);
  document.querySelector('[data-dash-withdraw]')?.addEventListener('click', () => openPay('ramp'));
  // Home's Move opens the Move page: to one of your own wallets on another network, or to someone else.
  document.querySelector('[data-dash-move]')?.addEventListener('click', () => void import('./walletMove').then((m) => m.openMove()));
  const withdraw = el('button', 'nav-balance__btn nav-balance__withdraw', 'Withdraw');
  withdraw.type = 'button';
  withdraw.title = 'Cash out to a card or bank, or send to another wallet';
  withdraw.addEventListener('click', () => openPay('ramp'));
  // An eye beside the value hides it (and the wallet's other totals) on this device, for someone looking over a shoulder.
  const HIDE_KEY = 'aretia:hideBalance';
  const eye = el('button', 'nav-balance__eye');
  eye.type = 'button';
  const hidden = (): boolean => document.documentElement.hasAttribute('data-hide-balance');
  const paintEye = (): void => {
    const on = hidden();
    eye.setAttribute('aria-pressed', String(on));
    eye.setAttribute('aria-label', on ? 'Show balance' : 'Hide balance');
    eye.title = on ? 'Show balance' : 'Hide balance';
    eye.innerHTML = on
      ? '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3 3.8M6.6 6.6C4 8.4 2.5 12 2.5 12s3.5 7 9.5 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/></svg>';
  };
  try {
    if (localStorage.getItem(HIDE_KEY) === '1') document.documentElement.setAttribute('data-hide-balance', '');
  } catch {
    // not kept
  }
  eye.addEventListener('click', () => {
    const on = !hidden();
    document.documentElement.toggleAttribute('data-hide-balance', on);
    try {
      if (on) localStorage.setItem(HIDE_KEY, '1');
      else localStorage.removeItem(HIDE_KEY);
    } catch {
      // not kept
    }
    paintEye();
    sync();
    // The wallet's own "Hide amounts" switch (Home and Settings) follows.
    const h = document.querySelector<HTMLElement>('[data-hide]');
    if (h && (h.getAttribute('aria-pressed') === 'true') !== on) h.click();
  });
  // ...and the eye follows that switch when it is changed in Settings.
  const hideSwitch = document.querySelector<HTMLElement>('[data-hide]');
  if (hideSwitch) {
    new MutationObserver(() => {
      const on = hideSwitch.getAttribute('aria-pressed') === 'true';
      if (on === hidden()) return;
      document.documentElement.toggleAttribute('data-hide-balance', on);
      try {
        if (on) localStorage.setItem(HIDE_KEY, '1');
        else localStorage.removeItem(HIDE_KEY);
      } catch {
        // not kept
      }
      paintEye();
      sync();
    }).observe(hideSwitch, { attributes: true, attributeFilter: ['aria-pressed'] });
    // Kept hidden from an earlier visit: hide Home's amounts too, once the wallet page has set up its switch.
    if (hidden()) window.setTimeout(() => hideSwitch.getAttribute('aria-pressed') !== 'true' && hideSwitch.click(), 0);
  }
  paintEye();
  box.append(value, eye, connect, deposit, withdraw);
  // Computers: the search is a round button beside the value, and Deposit and Withdraw sit on their own at the right of the bar.
  const searchBtn = el('button', 'nav-search-btn');
  searchBtn.type = 'button';
  searchBtn.setAttribute('aria-label', 'Search any token');
  searchBtn.title = 'Search any token';
  searchBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><span class="nav-search-btn__text">Search tokens</span><kbd class="nav-search-btn__key" aria-hidden="true">/</kbd>';
  searchBtn.classList.add('nav-search-btn--bar');
  const cash = el('div', 'nav-cash');
  // Computers: one Assets button; pointing at it (or tapping, or focusing it) opens a list of what the wallet holds and its value,
  // with Deposit and Withdraw at the bottom.
  const assetsBtn = el('button', 'nav-assets__btn', 'Assets');
  assetsBtn.type = 'button';
  assetsBtn.setAttribute('aria-haspopup', 'true');
  assetsBtn.setAttribute('aria-expanded', 'false');
  const panel = el('div', 'nav-assets__panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Your assets');
  const list = el('div', 'nav-assets__list');
  const foot = el('div', 'nav-assets__foot');
  // The overview card (as on big exchanges): the total, with an eye to hide it, and what it is in dollars when another currency is shown.
  const over = el('div', 'nav-assets__over');
  const overHead = el('div', 'nav-assets__overhead');
  const overEye = el('button', 'nav-assets__eye');
  overEye.type = 'button';
  overEye.addEventListener('click', () => eye.click());
  overHead.append(el('span', '', 'Assets overview'), overEye);
  const overTotal = el('strong', 'nav-assets__total', '—');
  const overUsd = el('span', 'nav-assets__usd');
  over.append(overHead, overTotal, overUsd);
  // Accounts: where each part of the money lives; a click opens that page.
  const go = (key: string): void => {
    setOpen(false);
    document.querySelector<HTMLButtonElement>(`#wapp-nav [data-nav="${key}"]`)?.click();
  };
  /** The amount beside each account (owner 2026-12-22): Spot and Perps, filled in by paintAssets. */
  const accountValue: Record<string, HTMLElement> = {};
  const section = (title: string, rows: [string, string, string][]): HTMLElement => {
    const s = el('div', 'nav-assets__sec');
    s.append(el('span', 'nav-assets__sectitle', title));
    for (const [key, label, sub] of rows) {
      const b = el('button', 'nav-assets__link nav-assets__link--acct');
      b.type = 'button';
      const v = el('strong', 'nav-assets__acctval', '—');
      accountValue[key] = v;
      b.append(el('div', 'nav-assets__accttext'), v);
      b.firstElementChild!.append(el('strong', '', label), el('span', '', sub));
      b.addEventListener('click', () => go(key));
      s.append(b);
    }
    return s;
  };
  const accounts = section('Accounts', [
    ['dashboard', 'Spot', 'Tokens on every network'],
    ['perps', 'Perps', 'Margin and open positions'],
  ]);
  const holdTitle = el('span', 'nav-assets__sectitle', 'Holdings');
  // Who this is: the person's mark and @username, as on the account card (copied from it, so it follows a new username).
  const who = el('div', 'nav-assets__who');
  const paintWho = (): void => {
    const card = document.querySelector<HTMLElement>('[data-account]');
    const name = card?.querySelector('strong')?.textContent?.trim() ?? '';
    const mark = card?.firstElementChild && card.firstElementChild.tagName !== 'DIV' ? card.firstElementChild.cloneNode(true) : null;
    who.replaceChildren(...(mark ? [mark] : []), el('strong', '', name || 'Wallet'));
    who.hidden = !name || name === 'Not connected';
  };
  paintWho();
  const accountCard = document.querySelector('[data-account]');
  if (accountCard) new MutationObserver(paintWho).observe(accountCard, { childList: true, subtree: true, characterData: true });
  // Sign out lives here, at the bottom, as a red card (owner 2026-12-14). It presses the signed-in wallet button, whose click signs out
  // (initSignOutMenu), so there is one way of signing out.
  const signOutCard = el('button', 'nav-assets__signout');
  signOutCard.type = 'button';
  signOutCard.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg><span>Sign out</span>';
  signOutCard.addEventListener('click', (e) => {
    e.stopPropagation();
    cash.classList.remove('is-open');
    document.querySelector<HTMLElement>('header.nav .aw-connect-btn[data-connected="true"]')?.click();
  });
  // Transfer between Spot (this wallet's own balance) and Perps (owner 2026-12-17): Perps opens its Add funds or Withdraw sheet.
  const transfer = el('div', 'nav-assets__sec nav-assets__transfer');
  transfer.append(el('span', 'nav-assets__sectitle', 'Transfer'));
  for (const [ask, label, sub] of [['1', 'Spot → Perps', 'Fund your perps account'], ['withdraw', 'Perps → Spot', 'Back to this wallet']] as const) {
    const b = el('button', '');
    b.type = 'button';
    b.append(el('span', '', label), el('small', '', sub));
    b.addEventListener('click', () => {
      cash.classList.remove('is-open');
      try {
        sessionStorage.setItem('aretia:open-perp-funds', ask);
      } catch {
        // private mode: Perps still opens
      }
      if (location.hash.startsWith('#/perps')) window.dispatchEvent(new HashChangeEvent('hashchange'));
      else location.hash = '#/perps';
    });
    transfer.append(b);
  }
  panel.append(who, over, foot, transfer, accounts, holdTitle, list, signOutCard);
  cash.append(assetsBtn, panel);
  // Computers: Deposit on its own beside Assets, the first thing to see.
  // "Add funds" beside More and Assets (owner 2026-12-22): the one way in to add money, not a button inside the Buy box.
  const barDeposit = el('button', 'nav-deposit-btn', 'Add funds');
  barDeposit.type = 'button';
  barDeposit.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span>Add funds</span>';
  const setOpen = (on: boolean): void => {
    cash.classList.toggle('is-open', on);
    assetsBtn.setAttribute('aria-expanded', String(on));
  };
  let leaveTimer = 0;
  cash.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    window.clearTimeout(leaveTimer);
    setOpen(true);
  });
  cash.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    leaveTimer = window.setTimeout(() => setOpen(false), 180);
  });
  assetsBtn.addEventListener('click', () => setOpen(!cash.classList.contains('is-open')));
  cash.addEventListener('focusout', (e) => {
    if (!cash.contains(e.relatedTarget as Node | null)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!cash.contains(e.target as Node)) setOpen(false);
  });
  window.addEventListener('hashchange', () => setOpen(false));
  barDeposit.addEventListener('click', openDepositSheet);
  for (const b of [deposit, withdraw]) b.addEventListener('click', () => setOpen(false));
  const money = (n: number): string => formatFiat(n) ?? '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const paintAssets = (): void => {
    const all = currentAssets();
    const hide = document.documentElement.hasAttribute('data-hide-balance');
    const sum = (perps: boolean): number => (all ?? []).reduce((t, a) => t + ((a.where === 'Perps') === perps && a.value !== null && Number.isFinite(a.value) ? a.value : 0), 0);
    for (const [key, perps] of [['dashboard', false], ['perps', true]] as const) {
      const v = accountValue[key];
      if (v) v.textContent = all === null ? '—' : hide ? '••••' : money(sum(perps));
    }
    if (all === null) {
      list.replaceChildren(el('p', 'nav-assets__empty', 'Loading your assets…'));
      return;
    }
    if (all.length === 0) {
      list.replaceChildren(el('p', 'nav-assets__empty', 'No assets yet. Deposit to start.'));
      return;
    }
    list.replaceChildren(
      ...sortAssets(mergeUsdc(all, money)).map((a) => {
        // A tap opens the token's chart (owner 2026-12-19).
        const row = a.href ? el('a', 'nav-assets__row nav-assets__row--link') : el('div', 'nav-assets__row');
        if (a.href && row instanceof HTMLAnchorElement) {
          row.href = a.href;
          row.addEventListener('click', () => cash.classList.remove('is-open'));
        }
        const pic = el('span', 'nav-assets__pic');
        const initials = a.symbol.slice(0, 2).toUpperCase();
        if (a.icon) {
          const img = el('img', '');
          img.src = a.icon;
          img.alt = '';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.replaceWith(document.createTextNode(initials)));
          pic.append(img);
        } else pic.textContent = initials;
        const text = el('span', 'nav-assets__text');
        // The name tells two rows of the same coin apart (Perps account USDC and the wallet's USDC looked like a duplicate).
        const where = a.name && a.name !== a.symbol ? a.name + ' · ' : '';
        // The merged USDC line's note already says where each part is (and its dollars), so it is shown alone.
        text.append(el('strong', '', a.symbol), el('span', '', a.where === 'All networks' ? (hide ? 'On every network' : a.name) : where + (hide ? '••••' : a.amount + ' ' + a.symbol)));
        const value = el('span', 'nav-assets__value', hide ? '••••' : a.value === null ? '—' : money(a.value));
        // Gain or loss since bought, small, beneath the value.
        if (!hide && typeof a.pnlPct === 'number' && Number.isFinite(a.pnlPct)) {
          const p = a.pnlPct;
          value.append(el('small', `nav-assets__pnl ${p > 0 ? 'is-up' : p < 0 ? 'is-down' : ''}`, `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(2)}%`));
        }
        row.append(pic, text, value);
        return row;
      }),
    );
  };
  window.addEventListener(ASSETS_EVENT, paintAssets);
  window.addEventListener(CURRENCY_EVENT, paintAssets);
  paintAssets();
  // Phones: beside the logo. Computers: the value first in the bar, then the search button; Deposit and Withdraw at the far right.
  const brand = bar.querySelector('.nav__brand');
  const wide = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1081px)') : null;
  // Computers: the light/dark switch lives at the bottom of the sidebar.
  const theme = bar.querySelector<HTMLElement>(':scope > .theme-toggle');
  const side = document.querySelector<HTMLElement>('.wapp__side');
  const place = (): void => {
    if (theme && side) {
      if (wide?.matches) {
        // Computers: beside Assets (placed below, once Assets is in the bar).
      } else if (theme.parentElement !== bar) {
        const conn = bar.querySelector(':scope > .nav__connect');
        if (conn) conn.before(theme);
        else bar.append(theme);
      }
    }
    if (wide?.matches) {
      const topNav = bar.querySelector(':scope > .wtn');
      if (topNav) {
        if (topNav.nextElementSibling !== box) topNav.after(box);
      } else if (brand) {
        if (brand.nextElementSibling !== box) brand.after(box);
      } else if (bar.firstElementChild !== box) bar.prepend(box);
      if (box.nextElementSibling !== searchBtn) box.after(searchBtn);
      if (deposit.parentElement !== foot) foot.append(deposit, withdraw);
      const end = bar.querySelector(':scope > .nav__toggle');
      if (cash.parentElement !== bar || (end && cash.nextElementSibling !== end)) {
        if (end) end.before(cash);
        else bar.append(cash);
      }
      if (barDeposit.nextElementSibling !== cash) cash.before(barDeposit);
      if (theme && theme.nextElementSibling !== barDeposit) barDeposit.before(theme);
    } else {
      if (deposit.parentElement !== box) box.append(deposit, withdraw);
      searchBtn.remove();
      cash.remove();
      barDeposit.remove();
      if (brand) {
        if (brand.nextElementSibling !== box) brand.after(box);
      } else if (bar.firstElementChild !== box) bar.prepend(box);
    }
  };
  place();
  new MutationObserver(place).observe(bar, { childList: true });
  wide?.addEventListener('change', place);

  const total = document.querySelector<HTMLElement>('[data-total]');
  const sync = (): void => {
    const on = root.dataset.connected === 'true';
    value.hidden = !on;
    deposit.hidden = !on;
    withdraw.hidden = !on;
    cash.hidden = !on;
    barDeposit.hidden = !on;
    paintAssets();
    connect.hidden = on;
    eye.hidden = !on;
    const shown = balanceText(total?.textContent);
    const usd = currency() === 'USD' ? null : parseUsd(shown);
    value.textContent = hidden() ? '••••••' : ((usd !== null ? formatFiat(usd) : null) ?? shown);
    overTotal.textContent = value.textContent;
    overUsd.textContent = !hidden() && usd !== null ? `≈ ${shown} USD`.replace('$', '') : '';
    overEye.innerHTML = eye.innerHTML;
    overEye.setAttribute('aria-label', eye.getAttribute('aria-label') ?? 'Hide balance');
  };
  window.addEventListener(CURRENCY_EVENT, () => sync());
  if (currency() !== 'USD') void loadRates();
  if (total) new MutationObserver(sync).observe(total, { childList: true, characterData: true, subtree: true });

  // Scrolling down the page moves the value to the middle of the bar; back at the top it returns beside the logo. On Home it only
  // shows once the page's own large value has scrolled away.
  const page = document.documentElement;
  let scrolled: boolean | null = null;
  const onScroll = (): void => {
    const y = window.scrollY;
    page.classList.toggle('is-scrolled-far', y > 200);
    const now = y > 24;
    if (now === scrolled) return;
    scrolled = now;
    if (now) {
      const b = bar.getBoundingClientRect();
      const v = value.getBoundingClientRect();
      value.style.setProperty('--shift', `${Math.round(b.left + b.width / 2 - (v.left + v.width / 2))}px`);
    }
    page.classList.toggle('is-scrolled', now);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('hashchange', () => {
    scrolled = null;
    window.setTimeout(onScroll, 50);
  });
  onScroll();
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-connected'] });
  sync();

  // Search: a round button beside the bottom bar opens the search box over the page; Escape or a tap elsewhere closes it.
  const fab = el('button', 'wapp-search-fab');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Search any token');
  fab.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  document.body.append(fab);
  const html = document.documentElement;
  const close = (): void => html.classList.remove('is-searching');
  const toggleSearch = (): void => {
    const open = !html.classList.contains('is-searching');
    html.classList.toggle('is-searching', open);
    if (open)
      window.setTimeout(() => {
        const box = document.querySelector<HTMLInputElement>('[data-wapp-search] input');
        box?.focus();
        box?.dispatchEvent(new Event('wapp-search-open'));
      }, 30);
  };
  // Phones: the round search button opens the Search page (walletSearchPage.ts).
  fab.addEventListener('click', () => (location.hash = '#/search'));
  searchBtn.addEventListener('click', toggleSearch);
  // Computers: / opens the search from anywhere, as on big trading sites (not while typing in a box).
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!searchBtn.isConnected) return;
    e.preventDefault();
    if (!html.classList.contains('is-searching')) toggleSearch();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (!html.classList.contains('is-searching') || fab.contains(t) || searchBtn.contains(t) || document.querySelector('[data-wapp-search]')?.contains(t)) return;
    close();
  });
  window.addEventListener('hashchange', close);
}

/** The signed-in wallet button opens one choice, Sign out, instead of the wallet pop-up (owner 2026-12-11). Phones reach it through the
 *  Wallet tile in the logo's sheet (walletMoreSheet.ts presses this hidden button), so there it shows above the bottom bar (2026-12-13). */
export function initSignOutMenu(): void {
  let menu: HTMLElement | null = null;
  const closeMenu = (): void => {
    menu?.remove();
    menu = null;
  };
  const signOut = async (): Promise<void> => {
    const w = window as unknown as { AretiaEmailLogin?: { signedIn?: () => boolean; signOut?: () => void }; AretiaWallet?: { disconnect?: () => Promise<unknown> } };
    window.dispatchEvent(new Event('aretia:disconnect-evm'));
    if (w.AretiaEmailLogin?.signedIn?.()) w.AretiaEmailLogin.signOut?.();
    try {
      await w.AretiaWallet?.disconnect?.();
    } catch {
      // the wallet's own disconnect failed: the page has still forgotten it
    }
  };
  document.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest?.('header.nav .aw-connect-btn');
    if (menu && !(e.target as Element).closest('.nav-signout-card__box')) closeMenu();
    if (!btn || btn.getAttribute('data-connected') !== 'true') return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (menu) return;
    // One click signs out (owner 2026-12-13: no dropdown, no confirm); a card like the sign-in card then says so.
    void signOut();
    menu = document.createElement('div');
    menu.className = 'nav-signout-card';
    menu.addEventListener('mousedown', (ev) => { if (ev.target === menu) closeMenu(); });
    const card = document.createElement('div');
    card.className = 'nav-signout-card__box';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Signed out of Aretia');
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'nav-signout-card__x';
    x.setAttribute('aria-label', 'Close');
    x.textContent = '×';
    x.addEventListener('click', closeMenu);
    const logo = document.createElement('img');
    logo.src = '/assets/logo-mark-white-inside.svg';
    logo.alt = '';
    logo.width = 72;
    logo.height = 63;
    const site = document.createElement('span');
    site.className = 'nav-signout-card__site';
    site.textContent = 'aretiafinance.com';
    const title = document.createElement('h2');
    title.textContent = "You're signed out";
    const note = document.createElement('p');
    note.textContent = 'Your wallet and money stay safe. Sign in again any time with Google, email or your wallet.';
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'nav-signout-card__go';
    out.textContent = 'Sign in again';
    out.addEventListener('click', () => {
      closeMenu();
      setTimeout(() => document.querySelector<HTMLElement>('header.nav .aw-connect-btn')?.click(), 50);
    });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'nav-signout-card__cancel';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', closeMenu);
    card.append(x, logo, site, title, note, out, cancel);
    menu.append(card);
    document.body.append(menu);
    out.focus();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
}
