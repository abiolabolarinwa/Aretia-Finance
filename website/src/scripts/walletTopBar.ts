/**
 * Phones: the site bar shows the connected wallet's value (the same figure as the dashboard's portfolio card) with a Deposit button,
 * or a Connect button before a wallet is connected. Search becomes a round button beside the bottom bar that opens the search box
 * over the page. Wider screens keep their bar as it was (see the max-width 720px rules in wallet/index.astro).
 */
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
  const deposit = el('button', 'nav-balance__btn nav-balance__deposit', 'Deposit');
  deposit.setAttribute('aria-label', 'Deposit');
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
  // Home's two buttons (phones).
  document.querySelector('[data-dash-deposit]')?.addEventListener('click', openDepositSheet);
  document.querySelector('[data-dash-withdraw]')?.addEventListener('click', () => openPay('ramp'));
  // Home's Move opens the Move page: to one of your own wallets on another network, or to someone else.
  document.querySelector('[data-dash-move]')?.addEventListener('click', () => void import('./walletMove').then((m) => m.openMove()));
  const withdraw = el('button', 'nav-balance__btn nav-balance__withdraw', 'Withdraw');
  withdraw.type = 'button';
  withdraw.title = 'Cash out to a card or bank, or send to another wallet';
  withdraw.addEventListener('click', () => openPay('ramp'));
  box.append(value, connect, deposit, withdraw);
  // Phones: beside the logo. Computers: just after the search box in the same bar (the search box arrives a little later).
  const brand = bar.querySelector('.nav__brand');
  const wide = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1081px)') : null;
  const place = (): void => {
    const search = bar.querySelector(':scope > .wapp-search');
    if (wide?.matches && search) {
      if (search.nextElementSibling !== box) search.after(box);
    } else if (brand) {
      if (brand.nextElementSibling !== box) brand.after(box);
    } else if (bar.firstElementChild !== box) bar.prepend(box);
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
    connect.hidden = on;
    value.textContent = balanceText(total?.textContent);
  };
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
  fab.addEventListener('click', () => {
    const open = !html.classList.contains('is-searching');
    html.classList.toggle('is-searching', open);
    if (open)
      window.setTimeout(() => {
        const box = document.querySelector<HTMLInputElement>('[data-wapp-search] input');
        box?.focus();
        box?.dispatchEvent(new Event('wapp-search-open'));
      }, 30);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (!html.classList.contains('is-searching') || fab.contains(t) || document.querySelector('[data-wapp-search]')?.contains(t)) return;
    close();
  });
  window.addEventListener('hashchange', close);
}
