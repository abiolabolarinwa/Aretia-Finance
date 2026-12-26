/**
 * Social (owner 2026-12-13, laid out like pump.fun's home on computers): news on the left, the live feed of big trades in the middle
 * (each trade a post: the trader, what they did, and the token as a card with Buy), and on the right what is trending and the wallets
 * trading the most right now. Phones show one column with Trades / News / Trending tabs.
 * Trades refresh every 5 seconds, trending every 30, news every 60, while the page is open and visible. Nothing here is invented:
 * every figure comes from Aretia's own index (/api/v1) or the publishers' headlines (/api/news).
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { OPEN_TOKEN_EVENT } from './walletSearch.js';
import { socialPosts } from './walletSocialPosts.js';
import { tokenLogo } from './walletSocialLogo.js';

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
interface Trend {
  chain: ChainId;
  base: { address: string; symbol: string; name: string; logo: string | null };
  price: { usd: number | null };
  changePct: { h24: number | null };
  volume: { usd: { h24: number | null } };
  txns?: { buys?: { h24?: number | null }; sells?: { h24?: number | null } };
}

/**
 * Trending markets worth showing (owner 2026-12-13): wash-traded copycats were filling the list (many tokens with the same ticker, tens of
 * millions in "volume" from a few dozen trades and an unmoved price). A market is left out when its price did not move (under 0.1% in
 * 24 hours), it had fewer than 30 trades, or its average trade is over $250,000. One token per ticker: the busiest. Pure.
 */
/** Wrapped coins and dollar coins: always busy, never news. */
const MAJORS = new Set(['SOL', 'WSOL', 'ETH', 'WETH', 'BTC', 'WBTC', 'CBBTC', 'CIRBTC', 'BNB', 'WBNB', 'POL', 'WPOL', 'MATIC', 'WMATIC', 'USDC', 'USDT', 'USDC.E', 'DAI', 'USD1', 'FDUSD', 'USDE', 'PYUSD']);
/** Networks whose top lists feed Social's trending (each asked on its own, so one network's copycats cannot fill the list). */
const TREND_CHAINS = ['solana', 'ethereum', 'bnb', 'base', 'polygon'] as const;

export function cleanTrending(list: readonly Trend[], max = 6): Trend[] {
  const out: Trend[] = [];
  const tickers = new Set<string>();
  const tokens = new Set<string>();
  const ranked = list.filter((p) => {
    const ch = p.changePct.h24;
    const vol = p.volume.usd.h24 ?? 0;
    const trades = (p.txns?.buys?.h24 ?? 0) + (p.txns?.sells?.h24 ?? 0);
    if (ch === null || Math.abs(ch) < 0.1 || ch <= -90) return false;
    if (trades < 30) return false;
    if (vol / trades > 250_000) return false;
    if (MAJORS.has((p.base.symbol || '').trim().toUpperCase())) return false;
    return true;
  });
  ranked.sort((a, b) => (b.volume.usd.h24 ?? 0) - (a.volume.usd.h24 ?? 0));
  for (const p of ranked) {
    const tick = (p.base.symbol || '').trim().toUpperCase();
    const key = `${p.chain}:${p.base.address.toLowerCase()}`;
    if (tokens.has(key) || (tick && tickers.has(tick))) continue;
    tokens.add(key);
    if (tick) tickers.add(tick);
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

// Big trades are asked for every 2 seconds while the page is open (owner 2026-12-26: "updated at the speed of light").
const TRADES_EVERY = 2_000;
const TREND_EVERY = 30_000;
const NEWS_EVERY = 60_000;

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

/** A colour of its own for each wallet (a hue from its address), so the same trader is recognisable down the feed. Pure. */
export function walletHue(a: string): number {
  let h = 0;
  for (let i = 0; i < a.length; i++) h = (h * 31 + a.charCodeAt(i)) % 360;
  return h;
}

const ADJ = ['Swift', 'Bold', 'Calm', 'Bright', 'Lucky', 'Clever', 'Brave', 'Quiet', 'Sharp', 'Steady', 'Sunny', 'Rapid', 'Noble', 'Keen', 'Cosmic', 'Golden'];
const NOUN = ['Falcon', 'Tiger', 'Otter', 'Comet', 'Lion', 'Fox', 'Hawk', 'Panda', 'Wolf', 'Orca', 'Eagle', 'Lynx', 'Raven', 'Bison', 'Cobra', 'Jaguar'];

/** A friendly name of its own for each wallet in place of its address (owner 2026-12-26), e.g. "Swift Falcon 42". Always the same for the
 *  same wallet, so a trader is recognisable down the feed; the full address is still copied with a tap. Pure. */
export function traderName(a: string): string {
  let h = 2166136261;
  const k = a.toLowerCase();
  for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619) >>> 0;
  return `${ADJ[h % 16]} ${NOUN[(h >>> 4) % 16]} ${(h >>> 8) % 100}`;
}

/** The Aretia mark on a circle in the wallet's own colour (owner 2026-12-26), so the brand is what people see down the feed. */
function avatar(account: string): HTMLElement {
  const a = el('span', 'wso-ava');
  const h = walletHue(account);
  a.style.background = `linear-gradient(135deg, hsl(${h} 72% 52%), hsl(${(h + 40) % 360} 72% 38%))`;
  a.setAttribute('aria-hidden', 'true');
  return a;
}

function openToken(chain: ChainId, address: string, symbol: string, name: string, icon: string | null, priceUsd: number | null): void {
  window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain, address, symbol, name, icon, decimals: null, liquidityUsd: null, priceUsd, fresh: false, risk: null } }));
}

function copyText(text: string, btn: HTMLElement): void {
  void navigator.clipboard?.writeText(text).then(() => {
    btn.classList.add('is-done');
    setTimeout(() => btn.classList.remove('is-done'), 1200);
  });
}

function post(t: LiveTrade, fresh: boolean): HTMLElement {
  const card = el('article', `wso-post is-${t.side}${fresh ? ' is-fresh' : ''}`);
  const left = el('div', 'wso-post__ava');
  left.append(avatar(t.account));
  const main = el('div', 'wso-post__main');
  const head = el('div', 'wso-post__head');
  const who = el('button', 'wso-who', traderName(t.account));
  who.type = 'button';
  who.title = `Copy wallet address (${short(t.account)})`;
  who.addEventListener('click', () => copyText(t.account, who));
  head.append(who, el('span', 'wso-dot', '·'), el('span', 'wso-time', ago(t.unix * 1000)), el('span', 'wso-dot', '·'), el('span', 'wso-net', CHAINS[t.chain]?.name ?? t.chain));
  const text = el('p', 'wso-post__text');
  text.append(el('span', `wso-side is-${t.side}`, t.side === 'buy' ? 'Bought' : 'Sold'), document.createTextNode(' '), el('strong', '', compactUsd(t.usd)), document.createTextNode(' of '), el('strong', '', t.token.symbol || '?'));
  // The token, as a card: picture with its network, name, the trade's size and the price, and Buy.
  const tok = el('div', 'wso-tok');
  const pic = el('span', 'wso-tok__pic');
  const badge = el('img', 'wso-chain');
  badge.src = `/assets/chains/${t.chain}.png`;
  badge.alt = '';
  pic.append(tokenLogo(t.chain, t.token.address, t.token.symbol, t.token.logo), badge);
  const names = el('div', 'wso-tok__names');
  names.append(el('strong', '', t.token.name || t.token.symbol || '?'), el('span', '', t.token.symbol));
  const fig = (label: string, value: string, cls = ''): HTMLElement => {
    const f = el('div', 'wso-tok__fig');
    f.append(el('span', '', label), el('strong', cls, value));
    return f;
  };
  const buy = el('button', 'wso-buy', 'Buy');
  buy.type = 'button';
  buy.setAttribute('aria-label', `Buy ${t.token.symbol}`);
  buy.addEventListener('click', (e) => {
    e.stopPropagation();
    openToken(t.chain, t.token.address, t.token.symbol, t.token.name, t.token.logo, t.priceUsd);
  });
  tok.append(pic, names, fig('Size', compactUsd(t.usd), t.side === 'buy' ? 'is-up' : 'is-down'), fig('Price', t.priceUsd ? formatPrice(t.priceUsd) : '–'), buy);
  tok.addEventListener('click', () => openToken(t.chain, t.token.address, t.token.symbol, t.token.name, t.token.logo, t.priceUsd));
  main.append(head, text, tok);
  card.append(left, main);
  return card;
}

function newsItem(n: News): HTMLElement {
  const item = el('article', 'wso-news');
  const meta = el('p', 'wso-meta');
  meta.append(el('strong', 'wso-source', n.source), document.createTextNode(` · ${ago(n.at)}`));
  for (const t of n.tokens ?? []) meta.append(el('span', 'wso-tag', t));
  const a = el('a', 'wso-headline', n.title);
  a.href = n.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  item.append(meta, a);
  return item;
}

function trendRow(p: Trend): HTMLElement {
  const row = el('button', 'wso-trend');
  row.type = 'button';
  const pic = el('span', 'wso-tok__pic');
  const badge = el('img', 'wso-chain');
  badge.src = `/assets/chains/${p.chain}.png`;
  badge.alt = '';
  pic.append(tokenLogo(p.chain, p.base.address, p.base.symbol, p.base.logo), badge);
  const names = el('div', 'wso-trend__names');
  names.append(el('strong', '', p.base.symbol), el('span', '', p.price.usd ? formatPrice(p.price.usd) : '–'));
  const right = el('div', 'wso-trend__right');
  const ch = p.changePct.h24;
  right.append(el('strong', '', compactUsd(p.volume.usd.h24)), el('span', ch === null ? '' : ch >= 0 ? 'is-up' : 'is-down', ch === null ? '–' : `${ch >= 0 ? '+' : ''}${Math.abs(ch) >= 1000 ? `${Math.round(ch).toLocaleString()}` : ch.toFixed(1)}%`));
  row.append(pic, names, right);
  row.addEventListener('click', () => openToken(p.chain, p.base.address, p.base.symbol, p.base.name, p.base.logo, p.price.usd));
  return row;
}

function skeleton(n: number, cls = 'wso-skel'): HTMLElement[] {
  return Array.from({ length: n }, () => {
    const s = el('div', cls);
    s.setAttribute('aria-hidden', 'true');
    s.append(el('span'), el('span'), el('span'));
    return s;
  });
}

export function initSocial(host: HTMLElement): { onShow(): void } {
  const root = el('div', 'wso');

  // Left: news.
  const newsCol = el('aside', 'wso-col wso-col--news');
  const newsHead = el('header', 'wso-colhead');
  newsHead.append(el('h3', '', 'News'), el('span', 'wso-live', 'Live'));
  const newsList = el('div', 'wso-scroll');
  newsList.append(...skeleton(6));
  newsCol.append(newsHead, newsList);

  // Middle: the feed of big trades, with tabs and a size filter.
  const feedCol = el('section', 'wso-col wso-col--feed');
  const feedHead = el('header', 'wso-feedhead');
  type Side = 'all' | 'buy' | 'sell' | 'posts';
  let side: Side = 'all';
  const tabs = el('div', 'wso-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabBtns: [Side, HTMLButtonElement][] = [];
  for (const [k, label] of [['posts', 'Posts'], ['all', 'Big trades'], ['buy', 'Buys'], ['sell', 'Sells']] as [Side, string][]) {
    const b = el('button', 'wso-tab', label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => {
      side = k;
      for (const [x, y] of tabBtns) y.setAttribute('aria-selected', String(x === side));
      showSide();
    });
    tabs.append(b);
    tabBtns.push([k, b]);
  }
  const sizes = el('div', 'wso-sizes');
  let min = 1_000;
  for (const [v, label] of [[1_000, '$1K+'], [10_000, '$10K+'], [50_000, '$50K+']] as [number, string][]) {
    const b = el('button', 'wso-chip', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(v === min));
    b.addEventListener('click', () => {
      min = v;
      for (const x of sizes.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
      known.clear();
      trades = [];
      feedList.replaceChildren(...skeleton(5, 'wso-skel wso-skel--post'));
      void loadTrades();
    });
    sizes.append(b);
  }
  feedHead.append(tabs, sizes);
  const feedNote = el('p', 'wso-note', 'Trades worth over the size you pick, on every network Aretia indexes, the moment they happen.');
  const feedList = el('div', 'wso-scroll wso-feed');
  feedList.setAttribute('aria-live', 'polite');
  feedList.append(...skeleton(5, 'wso-skel wso-skel--post'));
  const posts = socialPosts();
  feedCol.append(feedHead, feedNote, feedList, posts.root);
  // Posts or trades in the middle column.
  function showSide(): void {
    for (const [x, y] of tabBtns) y.setAttribute('aria-selected', String(x === side));
    const isPosts = side === 'posts';
    feedNote.hidden = isPosts;
    feedList.hidden = isPosts;
    sizes.hidden = isPosts;
    posts.root.hidden = !isPosts;
    if (isPosts) posts.show();
    else {
      posts.hide();
      paintFeed();
    }
  }

  // Right: what is trending, and the wallets trading the most in the feed right now.
  const side2 = el('aside', 'wso-col wso-col--side');
  const happening = el('section', 'wso-box');
  const hHead = el('header', 'wso-boxhead');
  hHead.append(el('h3', '', "What's happening"), el('span', 'wso-boxsub', 'Top tokens · 24h'));
  const trendList = el('div', 'wso-trends');
  trendList.append(...skeleton(5));
  happening.append(hHead, trendList);
  const whales = el('section', 'wso-box');
  const wHead = el('header', 'wso-boxhead');
  wHead.append(el('h3', '', 'Most active wallets'), el('span', 'wso-boxsub', 'In this feed'));
  const whaleList = el('div', 'wso-whales');
  whales.append(wHead, whaleList);
  side2.append(happening, whales);

  // Phones: one column, chosen with these tabs.
  type Pane = 'feed' | 'news' | 'side';
  const phoneTabs = el('div', 'wso-phonetabs');
  const paneBtns: [Pane, HTMLButtonElement][] = [];
  for (const [k, label] of [['feed', 'Trades'], ['news', 'News'], ['side', 'Trending']] as [Pane, string][]) {
    const b = el('button', 'wso-tab', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      root.dataset.wsoPane = k;
      for (const [x, y] of paneBtns) y.setAttribute('aria-selected', String(x === k));
    });
    phoneTabs.append(b);
    paneBtns.push([k, b]);
  }
  root.dataset.wsoPane = 'feed';
  side = 'posts';
  paneBtns[0]![1].setAttribute('aria-selected', 'true');

  const grid = el('div', 'wso-grid');
  grid.append(newsCol, feedCol, side2);
  root.append(phoneTabs, grid);
  host.replaceChildren(root);

  const known = new Set<string>();
  let trades: LiveTrade[] = [];
  let freshIds = new Set<string>();
  const visible = (): boolean => document.visibilityState === 'visible' && !host.closest('[hidden]');

  function paintFeed(): void {
    const shown = trades.filter((t) => side === 'all' || t.side === side);
    feedList.replaceChildren(...(shown.length ? shown.map((t) => post(t, freshIds.has(t.id))) : [el('p', 'wso-empty', 'No trades this size in the last few minutes. Try a smaller size.')]));
    // The wallets with the most dollars traded among the trades on screen.
    const by = new Map<string, { usd: number; n: number; chain: ChainId }>();
    for (const t of trades) {
      const w = by.get(t.account) ?? { usd: 0, n: 0, chain: t.chain };
      w.usd += t.usd;
      w.n += 1;
      by.set(t.account, w);
    }
    const top = [...by].sort((a, b) => b[1].usd - a[1].usd).slice(0, 5);
    whaleList.replaceChildren(
      ...(top.length
        ? top.map(([acct, w]) => {
            const row = el('div', 'wso-whale');
            const names = el('div', 'wso-whale__names');
            names.append(el('strong', '', traderName(acct)), el('span', '', `${w.n} trade${w.n === 1 ? '' : 's'} · ${CHAINS[w.chain]?.name ?? w.chain}`));
            const copy = el('button', 'wso-copy', 'Copy');
            copy.type = 'button';
            copy.title = 'Copy wallet address';
            copy.addEventListener('click', () => copyText(acct, copy));
            row.append(avatar(acct), names, el('strong', 'wso-whale__usd', compactUsd(w.usd)), copy);
            return row;
          })
        : [el('p', 'wso-empty', 'Waiting for trades…')]),
    );
  }

  async function loadTrades(): Promise<void> {
    if (!visible()) return;
    try {
      const res = await fetch(`/api/v1/trades/live?min=${min}&limit=40`, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const rows = ((await res.json()) as { data?: LiveTrade[] }).data ?? [];
      const first = known.size === 0;
      freshIds = new Set(first ? [] : rows.filter((t) => !known.has(t.id)).map((t) => t.id));
      for (const t of rows) known.add(t.id);
      if (known.size > 2000) known.clear();
      trades = rows;
      paintFeed();
      root.classList.remove('is-offline');
    } catch {
      root.classList.add('is-offline');
      if (trades.length === 0) feedList.replaceChildren(el('p', 'wso-empty', 'Trades could not be loaded. Retrying…'));
    }
  }
  async function loadTrending(): Promise<void> {
    if (!visible()) return;
    try {
      const lists = await Promise.all(
        TREND_CHAINS.map(async (c) => {
          const res = await fetch(`/api/v1/pools/top?chain=${c}&limit=60`, { headers: { accept: 'application/json' } });
          if (!res.ok) return [] as Trend[];
          const body = (await res.json()) as { data?: Trend[] | { ranked?: Trend[] } };
          return Array.isArray(body.data) ? body.data : body.data?.ranked ?? [];
        }),
      );
      const list = lists.flat();
      if (!list.length) throw new Error('empty');
      const one = cleanTrending(list);
      trendList.replaceChildren(...(one.length ? one.map(trendRow) : [el('p', 'wso-empty', 'Nothing trending right now.')]));
    } catch {
      if (!trendList.querySelector('.wso-trend')) trendList.replaceChildren(el('p', 'wso-empty', 'Could not be loaded. Retrying…'));
    }
  }
  async function loadNews(): Promise<void> {
    if (!visible()) return;
    try {
      const res = await fetch('/api/news', { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const items = ((await res.json()) as { data?: News[] }).data ?? [];
      newsList.replaceChildren(...(items.length ? items.map(newsItem) : [el('p', 'wso-empty', 'No headlines right now.')]));
    } catch {
      if (!newsList.querySelector('.wso-news')) newsList.replaceChildren(el('p', 'wso-empty', 'News could not be loaded. Retrying…'));
    }
  }

  // Live (owner 2026-12-26): the data server says "new trades were just saved" on its stream, and the feed fetches them at once instead
  // of waiting for the next 2-second check (which stays, in case the stream is down). At most one fetch a second.
  let live: EventSource | null = null;
  let lastPull = 0;
  let pullTimer: ReturnType<typeof setTimeout> | null = null;
  const pullSoon = (): void => {
    if (!visible()) {
      // Social is no longer on screen: stop listening until it is opened again.
      live?.close();
      live = null;
      return;
    }
    if (pullTimer !== null) return;
    const wait = Math.max(0, 1000 - (Date.now() - lastPull));
    pullTimer = setTimeout(() => {
      pullTimer = null;
      lastPull = Date.now();
      void loadTrades();
    }, wait);
  };
  const openLive = (): void => {
    if (live || typeof EventSource === 'undefined' || document.hidden) return;
    const base = String(import.meta.env.PUBLIC_MARKET_STREAM_URL ?? 'https://data.aretiafinance.org/stream');
    try {
      live = new EventSource(`${base}?keys=trades:live`);
      live.addEventListener('u', pullSoon);
    } catch {
      live = null;
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      live?.close();
      live = null;
    } else if (timers) openLive();
  });

  let timers: ReturnType<typeof setInterval>[] | null = null;
  return {
    onShow() {
      openLive();
      void loadTrades();
      void loadTrending();
      void loadNews();
      showSide();
      timers ??= [setInterval(() => void loadTrades(), TRADES_EVERY), setInterval(() => void loadTrending(), TREND_EVERY), setInterval(() => void loadNews(), NEWS_EVERY)];
    },
  };
}
