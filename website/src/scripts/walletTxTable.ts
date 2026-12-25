/**
 * The Transactions table under the chart: the pool's recent trades (last 24 hours, up to 300), newest first, with the
 * time, buy or sell, value, both amounts, price, the trader and a link to the transaction on the chain's explorer.
 * "All / Buys / Sells" narrows the list. It checks for new trades every second while it is on screen and the tab is in
 * front, and the times move on every second. (Most checks are served from the server's short cache, and the newest trades
 * run about half a minute behind the chain, because that is how far behind GeckoTerminal's own feed is.)
 *
 * Where the rows come from, and how they are cleaned, is in src/swings/charts/trades.ts. Everything drawn here is set as
 * text, never as markup, and every link is built from a hash or address that passed a strict pattern.
 */
import type { ChainId } from '../swings/core/types.js';
import { fetchTrades, formatAmount, formatTradeUsd, timeAgo, traderLink, txLink, type Trade, type TradeSide } from '../swings/charts/trades.js';
import { formatPrice } from '../swings/market/types.js';
import { fetchIndexedTrades } from '../swings/mi/clientRows.js';
import { renderCharts } from './walletTxCharts.js';

const REFRESH_MS = 1_000;
/** How often the trades themselves are read again. Every second made hundreds of requests while a page stayed open. */
const LOAD_EVERY_MS = 5_000;

export interface TradesOptions {
  chain: ChainId;
  pool: string;
  /** Which token of the pool is being looked at (the chart's token): the first ("base", the default) or the second. */
  token?: TradeSide;
  /** Names for the two amount columns: the token being looked at, and the other side of the pool. */
  symbol: string;
  quoteSymbol?: string;
  /** 'aretia': trades come from Aretia's Market Indexer (its stored on-chain trades), not from an outside feed. */
  source?: 'aretia';
  /** With source 'aretia': whether the quote is a dollar stablecoin, so a dollar value can be shown. */
  quoteIsDollar?: boolean;
}

export interface TradesTable {
  dispose(): void;
}

type Filter = 'all' | 'buy' | 'sell';
type View = 'table' | 'charts';
/** The view the person last chose, kept while they move from one token to the next. */
let rememberedView: View = 'table';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const shortId = (id: string): string => (id.length <= 11 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`);

/** Draws the table into `host` and keeps it fresh until disposed. */
/** Each pool's last trades seen in this visit, so a token opened again shows its table at once (owner 2026-12-25). */
const seenTrades = new Map<string, Trade[]>();
/** Trades read before the page opened (a finger on the token's row), joined by the table's first read. */
const earlyTrades = new Map<string, { at: number; promise: Promise<Trade[]> }>();
const tradesKey = (chain: string, pool: string, side: string): string => `${chain}|${pool}|${side}`;

/** Starts reading a pool's trades before its page opens. Safe to call often and to ignore. */
export function prefetchTrades(chain: TradesOptions['chain'], pool: string, side: TradeSide = 'base'): void {
  const key = tradesKey(chain, pool, side);
  const hit = earlyTrades.get(key);
  if (hit && Date.now() - hit.at < 10_000) return;
  const promise = fetchTrades(chain, pool, side);
  promise.catch(() => earlyTrades.delete(key));
  earlyTrades.set(key, { at: Date.now(), promise });
  if (earlyTrades.size > 30) earlyTrades.delete(earlyTrades.keys().next().value as string);
}

export function mountTrades(host: HTMLElement, o: TradesOptions, deps: { fetchImpl?: typeof fetch; now?: () => number } = {}): TradesTable {
  const now = deps.now ?? Date.now;
  const side = o.token ?? 'base';
  const key = tradesKey(o.chain, o.pool, side);
  let rows: Trade[] | null = o.source === 'aretia' ? null : (seenTrades.get(key) ?? null);
  let problem: string | null = null;
  let filter: Filter = 'all';
  let view: View = rememberedView;
  let disposed = false;
  let loading = false;
  /** Consecutive failed reads, and the time before which the next read is not tried. */
  let failures = 0;
  let retryAt = 0;
  /** When the last read started. */
  let loadedAt = 0;
  /** Cancels a read still under way when the table is closed. */
  const active = new AbortController();

  const root = node('section', 'wapp-tx');
  root.setAttribute('aria-label', 'Transactions');
  const head = node('div', 'wapp-tx__head');
  head.append(node('h3', 'wapp-tx__title', 'Transactions'));
  const chips = node('div', 'wapp__seg wapp-tx__filters');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Show');
  const buttons = new Map<Filter, HTMLButtonElement>();
  for (const [value, label] of [['all', 'All'], ['buy', 'Buys'], ['sell', 'Sells']] as const) {
    const b = node('button', 'wapp__chip wapp__chip--btn', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      filter = value;
      draw();
    });
    buttons.set(value, b);
    chips.append(b);
  }
  // Beside All / Buys / Sells: the trades as a table, or as charts (buys against sells, sizes, value over time, who traded).
  const views = node('div', 'wapp__seg wapp-tx__views');
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'View');
  const viewButtons = new Map<View, HTMLButtonElement>();
  for (const [value, label] of [['table', 'Table'], ['charts', 'Charts']] as const) {
    const b = node('button', 'wapp__chip wapp__chip--btn', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      view = value;
      rememberedView = value;
      draw();
    });
    viewButtons.set(value, b);
    views.append(b);
  }
  head.append(chips, views);
  const scroll = node('div', 'wapp-tx__scroll');
  // Lenis (smooth scrolling) would swallow the mouse wheel here; this list scrolls by itself.
  scroll.setAttribute('data-lenis-prevent', '');
  root.append(head, scroll);
  host.replaceChildren(root);

  function message(text: string): void {
    const p = node('p', 'wapp__fine wapp-tx__empty', text);
    p.setAttribute('role', 'status');
    scroll.replaceChildren(p);
  }

  function link(href: string | null, label: string, title: string): HTMLElement {
    if (!href) return node('span', '', label);
    const a = node('a', 'wapp-tx__link', label);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    a.title = title;
    return a;
  }

  function draw(): void {
    for (const [value, b] of buttons) b.setAttribute('aria-pressed', String(value === filter));
    for (const [value, b] of viewButtons) b.setAttribute('aria-pressed', String(value === view));
    scroll.classList.toggle('is-charts', view === 'charts');
    if (rows === null) return message(problem ?? 'Loading trades…');
    const shown = filter === 'all' ? rows : rows.filter((r) => r.kind === filter);
    if (shown.length === 0) return message(rows.length === 0 ? 'No trades in the last 24 hours.' : `No ${filter === 'buy' ? 'buys' : 'sells'} in these trades.`);
    if (view === 'charts') return renderCharts(scroll, shown, { chain: o.chain, ...(o.quoteSymbol ? { quoteSymbol: o.quoteSymbol } : {}) });
    const table = node('table', 'wapp-tx__table');
    const thead = node('thead');
    const hr = node('tr');
    for (const [label, cls] of [['Date', ''], ['Type', ''], ['USD', 'num'], [o.symbol, 'num'], [o.quoteSymbol || 'Pair', 'num'], ['Price', 'num'], ['Trader', ''], ['Txn', '']] as const) {
      const th = node('th', cls, label);
      th.scope = 'col';
      hr.append(th);
    }
    thead.append(hr);
    const tbody = node('tbody');
    const t = now();
    for (const r of shown) {
      const tr = node('tr', r.kind === 'buy' ? 'is-buy' : 'is-sell');
      const date = node('td', 'wapp-tx__date', timeAgo(r.t, t));
      date.dataset.t = String(r.t);
      date.title = new Date(r.t).toLocaleString();
      const type = node('td', 'wapp-tx__type', `${r.kind === 'buy' ? '▲' : '▼'} ${r.kind === 'buy' ? 'Buy' : 'Sell'}`);
      const trader = node('td', 'wapp-tx__trader');
      trader.append(link(traderLink(o.chain, r.trader), shortId(r.trader), r.trader));
      const txn = node('td', 'wapp-tx__txn');
      const a = link(txLink(o.chain, r.tx), '↗', 'Open this transaction in the block explorer');
      a.setAttribute('aria-label', 'Open this transaction in the block explorer');
      txn.append(a);
      tr.append(date, type, node('td', 'num', formatTradeUsd(r.usd)), node('td', 'num', formatAmount(r.tokenAmount)), node('td', 'num', formatAmount(r.quoteAmount)), node('td', 'num', formatPrice(r.priceUsd)), trader, txn);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    // Redrawing builds a new table, so keep the reader's place in the list.
    const top = scroll.scrollTop;
    scroll.replaceChildren(table);
    scroll.scrollTop = top;
  }

  /** "6s ago" moves on every second without rebuilding the table. */
  function updateTimes(): void {
    const t = now();
    for (const cell of scroll.querySelectorAll<HTMLElement>('td.wapp-tx__date')) cell.textContent = timeAgo(Number(cell.dataset.t), t);
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    loadedAt = now();
    try {
      const early = o.source !== 'aretia' && !deps.fetchImpl ? earlyTrades.get(key) : undefined;
      if (early) earlyTrades.delete(key);
      const next = o.source === 'aretia' ? await fetchIndexedTrades(o.chain, o.pool, o.quoteIsDollar === true, deps.fetchImpl, active.signal) : early && now() - early.at < 10_000 ? await early.promise : await fetchTrades(o.chain, o.pool, side, deps.fetchImpl, active.signal, now);
      if (o.source !== 'aretia') {
        seenTrades.set(key, next);
        if (seenTrades.size > 30) seenTrades.delete(seenTrades.keys().next().value as string);
      }
      if (disposed) return;
      failures = 0;
      retryAt = 0;
      // Most reads return what is already on screen (new trades arrive a few at a time), so only a changed list is redrawn.
      const same = rows !== null && rows.length === next.length && rows[0]?.tx === next[0]?.tx && rows[rows.length - 1]?.tx === next[next.length - 1]?.tx;
      rows = next;
      problem = null;
      if (same) updateTimes();
      else draw();
    } catch (e) {
      if (disposed) return;
      // A failing source is asked less and less often (2s, 4s, ... up to 15s) instead of every second.
      failures++;
      retryAt = now() + Math.min(15_000, 1000 * 2 ** failures);
      // Keep what is already on screen; only say so when there is nothing to show yet.
      if (rows === null) {
        problem = e instanceof Error ? e.message : 'The trades could not be loaded.';
        draw();
      } else updateTimes();
    } finally {
      loading = false;
    }
  }

  draw();
  void load();
  const timer = setInterval(() => {
    // Stop when the table is gone from the page or the tab is in the background.
    if (disposed || !root.isConnected || document.hidden) return;
    // A read still in flight, or a source being given a rest after failing, is left alone; meanwhile the times keep moving.
    if (loading || now() < retryAt || now() - loadedAt < LOAD_EVERY_MS) updateTimes();
    else void load();
  }, REFRESH_MS);

  return {
    dispose() {
      disposed = true;
      clearInterval(timer);
      active.abort();
      host.replaceChildren();
    },
  };
}
