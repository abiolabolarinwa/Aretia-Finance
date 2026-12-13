/**
 * Social (owner 2026-12-13): a live feed of big trades on every network Aretia indexes (GET /api/v1/trades/live) beside the latest
 * crypto and markets headlines (/api/news). Computers show the two side by side; phones show one list with Live / Trades / News tabs.
 * Trades refresh every 5 seconds and news every 60 while the page is open and visible. Every trade has "Buy", which opens the token's
 * trade ticket (the person still approves it in their wallet); every headline links to the publisher's own story.
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { OPEN_TOKEN_EVENT } from './walletSearch.js';

interface LiveTrade {
  id: string;
  chain: ChainId;
  pool: string;
  dex: string;
  side: 'buy' | 'sell';
  usd: number;
  priceUsd: number | null;
  unix: number;
  account: string;
  token: { address: string; symbol: string; name: string; logo: string | null };
}
interface News {
  title: string;
  url: string;
  source: string;
  at: number;
  tokens?: string[];
}

const TRADES_EVERY = 5_000;
const NEWS_EVERY = 60_000;
const MIN_CHOICES: readonly [number, string][] = [[1_000, '$1K+'], [10_000, '$10K+'], [50_000, '$50K+']];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** "12s", "4m", "3h", "2d". Pure. */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

const short = (a: string): string => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

function logo(src: string | null, symbol: string): HTMLElement {
  const letters = el('span', 'wso-logo is-letters', (symbol || '?').slice(0, 2).toUpperCase());
  if (!src || !/^https:\/\//.test(src)) return letters;
  const img = el('img', 'wso-logo');
  img.src = src;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => img.replaceWith(letters), { once: true });
  return img;
}

function tradeCard(t: LiveTrade, fresh: boolean): HTMLElement {
  const card = el('article', `wso-card wso-trade is-${t.side}${fresh ? ' is-fresh' : ''}`);
  const pic = el('span', 'wso-pic');
  const badge = el('img', 'wso-chain');
  badge.src = `/assets/chains/${t.chain}.png`;
  badge.alt = CHAINS[t.chain]?.name ?? t.chain;
  pic.append(logo(t.token.logo, t.token.symbol), badge);
  const body = el('div', 'wso-body');
  const line = el('p', 'wso-line');
  line.append(el('span', `wso-side is-${t.side}`, t.side === 'buy' ? 'Bought' : 'Sold'), el('strong', 'wso-usd', compactUsd(t.usd)), document.createTextNode(' of '), el('strong', 'wso-sym', t.token.symbol || '?'));
  const meta = el('p', 'wso-meta', `${short(t.account)} · ${CHAINS[t.chain]?.name ?? t.chain}${t.priceUsd ? ` · ${formatPrice(t.priceUsd)}` : ''} · ${ago(t.unix * 1000)} ago`);
  body.append(line, meta);
  const buy = el('button', 'wso-buy', 'Buy');
  buy.type = 'button';
  buy.setAttribute('aria-label', `Buy ${t.token.symbol}`);
  buy.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain: t.chain, address: t.token.address, symbol: t.token.symbol, name: t.token.name, icon: t.token.logo, decimals: null, liquidityUsd: null, priceUsd: t.priceUsd, fresh: false, risk: null } }));
  });
  card.append(pic, body, buy);
  return card;
}

function newsCard(n: News): HTMLElement {
  const card = el('article', 'wso-card wso-news');
  const a = el('a', 'wso-headline', n.title);
  a.href = n.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  const meta = el('p', 'wso-meta');
  meta.append(el('strong', 'wso-source', n.source), document.createTextNode(` · ${ago(n.at)} ago`));
  for (const t of n.tokens ?? []) meta.append(el('span', 'wso-tag', t));
  card.append(meta, a);
  return card;
}

function skeleton(n: number): HTMLElement[] {
  return Array.from({ length: n }, () => {
    const s = el('div', 'wso-card wso-skel');
    s.setAttribute('aria-hidden', 'true');
    s.append(el('span'), el('span'), el('span'));
    return s;
  });
}

export function initSocial(host: HTMLElement): { onShow(): void } {
  const root = el('div', 'wso');
  const head = el('header', 'wso-head');
  const title = el('div', 'wso-title');
  title.append(el('h2', '', 'Social'), el('p', 'wso-sub', 'Big trades on every network as they happen, and the latest market news.'));
  const live = el('span', 'wso-live', 'Live');
  head.append(title, live);

  // Phones: one list at a time.
  type Tab = 'all' | 'trades' | 'news';
  let tab: Tab = 'all';
  const tabs = el('div', 'wso-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabBtns: [Tab, HTMLButtonElement][] = [];
  for (const [k, label] of [['all', 'Live'], ['trades', 'Big trades'], ['news', 'News']] as [Tab, string][]) {
    const b = el('button', 'wso-tab', label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => {
      tab = k;
      paintTabs();
    });
    tabs.append(b);
    tabBtns.push([k, b]);
  }
  const paintTabs = (): void => {
    for (const [k, b] of tabBtns) b.setAttribute('aria-selected', String(k === tab));
    root.dataset.tab = tab;
  };

  const tradesCol = el('section', 'wso-col wso-col--trades');
  const tradesHead = el('div', 'wso-colhead');
  const minBox = el('div', 'wso-min');
  let min = MIN_CHOICES[0]![0];
  for (const [v, label] of MIN_CHOICES) {
    const b = el('button', 'wso-chip', label);
    b.type = 'button';
    b.dataset.v = String(v);
    b.addEventListener('click', () => {
      min = v;
      for (const x of minBox.querySelectorAll<HTMLButtonElement>('button')) x.setAttribute('aria-pressed', String(x.dataset.v === String(min)));
      known.clear();
      tradeList.replaceChildren(...skeleton(6));
      void loadTrades();
    });
    b.setAttribute('aria-pressed', String(v === min));
    minBox.append(b);
  }
  tradesHead.append(el('h3', '', 'Big trades'), minBox);
  const tradeList = el('div', 'wso-list');
  tradeList.setAttribute('aria-live', 'polite');
  tradeList.append(...skeleton(6));
  tradesCol.append(tradesHead, tradeList);

  const newsCol = el('section', 'wso-col wso-col--news');
  const newsHead = el('div', 'wso-colhead');
  newsHead.append(el('h3', '', 'News'));
  const newsList = el('div', 'wso-list');
  newsList.append(...skeleton(6));
  newsCol.append(newsHead, newsList);

  const cols = el('div', 'wso-cols');
  cols.append(tradesCol, newsCol);
  root.append(head, tabs, cols);
  host.replaceChildren(root);
  paintTabs();

  const known = new Set<string>();
  let tradesTimer: ReturnType<typeof setInterval> | null = null;
  let newsTimer: ReturnType<typeof setInterval> | null = null;
  const visible = (): boolean => document.visibilityState === 'visible' && !host.closest('[hidden]');

  async function loadTrades(): Promise<void> {
    if (!visible()) return;
    try {
      const res = await fetch(`/api/v1/trades/live?min=${min}&limit=40`, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const rows = ((await res.json()) as { data?: LiveTrade[] }).data ?? [];
      const first = known.size === 0;
      const cards = rows.map((t) => {
        const isNew = !known.has(t.id);
        known.add(t.id);
        return tradeCard(t, isNew && !first);
      });
      if (known.size > 2000) known.clear();
      tradeList.replaceChildren(...(cards.length ? cards : [el('p', 'wso-empty', 'No trades this size in the last few minutes. Try a smaller size.')]));
      live.classList.remove('is-off');
    } catch {
      live.classList.add('is-off');
      if (known.size === 0) tradeList.replaceChildren(el('p', 'wso-empty', 'Trades could not be loaded. Retrying…'));
    }
  }
  async function loadNews(): Promise<void> {
    if (!visible()) return;
    try {
      const res = await fetch('/api/news', { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const items = ((await res.json()) as { data?: News[] }).data ?? [];
      newsList.replaceChildren(...(items.length ? items.map(newsCard) : [el('p', 'wso-empty', 'No headlines right now.')]));
    } catch {
      if (!newsList.querySelector('.wso-news')) newsList.replaceChildren(el('p', 'wso-empty', 'News could not be loaded. Retrying…'));
    }
  }

  return {
    onShow() {
      void loadTrades();
      void loadNews();
      tradesTimer ??= setInterval(() => void loadTrades(), TRADES_EVERY);
      newsTimer ??= setInterval(() => void loadNews(), NEWS_EVERY);
    },
  };
}
