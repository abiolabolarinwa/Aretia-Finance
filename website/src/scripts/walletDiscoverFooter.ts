/**
 * Discover footer (owner 2026-12-19, like fomo's desktop app): a thin bar fixed to the bottom of Discover on desktop, with live prices
 * and 24-hour changes of the main coins of every network Aretia trades on, a "Live" light, and Privacy, Terms, Help and X.
 * Prices come from Hyperliquid in one request (walletPopular.quotes, the same feed Popular uses), refreshed every 30 seconds while shown.
 * Hidden on phones (the bottom tab bar is there) and on every other page.
 */
import { formatPrice, quotes } from './walletPopular';

/** The main coin of each network: Bitcoin, Ethereum (and Base/Arbitrum), Solana, BNB Chain, Hyperliquid, Polygon. */
const COINS: { coin: string; label: string; color: string }[] = [
  { coin: 'BTC', label: 'BTC', color: '#f7931a' },
  { coin: 'ETH', label: 'ETH', color: '#627eea' },
  { coin: 'SOL', label: 'SOL', color: '#14f195' },
  { coin: 'BNB', label: 'BNB', color: '#f3ba2f' },
  { coin: 'HYPE', label: 'HYPE', color: '#50e3c2' },
  { coin: 'POL', label: 'POL', color: '#8247e5' },
];
const X_URL = 'https://x.com/AretiaFinance';

const onDiscover = (): boolean => location.pathname.replace(/\/+$/, '') === '/discover' || /^#\/swings(\/|$)/.test(location.hash);

export function initDiscoverFooter(): void {
  if (document.querySelector('.wapp-dfoot')) return;
  const bar = document.createElement('footer');
  bar.className = 'wapp-dfoot';
  bar.setAttribute('aria-label', 'Market prices and links');
  const ticker = document.createElement('div');
  ticker.className = 'wapp-dfoot__ticker';
  const cells = new Map<string, { price: HTMLElement; change: HTMLElement }>();
  for (const c of COINS) {
    const cell = document.createElement('span');
    cell.className = 'wapp-dfoot__coin';
    const dot = document.createElement('i');
    dot.style.background = c.color;
    const name = document.createElement('b');
    name.textContent = c.label;
    const price = document.createElement('span');
    price.className = 'wapp-dfoot__px';
    price.textContent = '…';
    const change = document.createElement('span');
    change.className = 'wapp-dfoot__ch';
    cell.append(dot, name, price, change);
    ticker.append(cell);
    cells.set(c.coin, { price, change });
  }
  const right = document.createElement('nav');
  right.className = 'wapp-dfoot__links';
  const live = document.createElement('span');
  live.className = 'wapp-dfoot__live';
  live.textContent = 'Live';
  right.append(live);
  // Launch and Launch Box (owner 2026-12-20).
  for (const [label, href] of [['Create Your Own Token', '#/launch'], ['See Tokens Created on Aretia', '#/launchbox']] as const) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = label;
    right.append(a);
  }
  // Promote your token (owner 2026-12-19): opens the promote form in place (walletTopNav.ts handles [data-promote-link]).
  const promote = document.createElement('a');
  promote.href = '/wallet?promote=1';
  promote.textContent = 'Promote your token';
  promote.dataset.promoteLink = '';
  right.append(promote);
  for (const [label, href] of [['Privacy', '/privacy'], ['Terms', '/terms'], ['Help', '/support']] as const) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = label;
    right.append(a);
  }
  const x = document.createElement('a');
  x.href = X_URL;
  x.target = '_blank';
  x.rel = 'noopener noreferrer';
  x.setAttribute('aria-label', 'Aretia on X');
  x.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M18.9 2H22l-7.6 8.7L23 22h-6.8l-5.3-6.9L4.8 22H1.7l8.1-9.3L1 2h7l4.8 6.3L18.9 2Zm-1.2 18h1.7L6.4 3.9H4.6L17.7 20Z"/></svg>';
  right.append(x);
  bar.append(ticker, right);
  document.body.append(bar);

  let timer = 0;
  const load = (): void => {
    void quotes()
      .then((q) => {
        live.classList.remove('is-off');
        for (const c of COINS) {
          const v = q.get(c.coin);
          const cell = cells.get(c.coin)!;
          cell.price.textContent = v ? formatPrice(v.price) : '—';
          const ch = v?.change ?? null;
          cell.change.textContent = ch === null ? '' : `${ch >= 0 ? '▲' : '▼'}${Math.abs(ch).toFixed(2)}%`;
          cell.change.classList.toggle('is-up', ch !== null && ch >= 0);
          cell.change.classList.toggle('is-down', ch !== null && ch < 0);
        }
      })
      .catch(() => live.classList.add('is-off'));
  };
  const sync = (): void => {
    const show = onDiscover();
    bar.classList.toggle('is-on', show);
    document.documentElement.classList.toggle('has-dfoot', show);
    if (show && !timer) {
      load();
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') load();
      }, 30_000);
    } else if (!show && timer) {
      clearInterval(timer);
      timer = 0;
    }
  };
  window.addEventListener('hashchange', sync);
  window.addEventListener('popstate', sync);
  // Clean addresses change the path without a hashchange: check again after clicks too.
  document.addEventListener('click', () => setTimeout(sync, 0));
  sync();
}
