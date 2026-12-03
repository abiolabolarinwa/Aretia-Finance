/**
 * Perps shown inside Markets: when Perps is chosen in the Tokens · Perps · Stocks switch, the list under the switch becomes Hyperliquid's
 * perpetual markets, drawn as the same cards as the token board, with its own filters (Volume, Gainers, Losers, Funding high and low, Open
 * interest) in place of the token list icons. A card opens that market on the Perpetual Market page.
 */
import { createHlClient, fundingView, type HlClient, type PerpMarket } from '../swings/perps/hyperliquid.js';
import { compactUsd, formatChange, formatPrice } from '../swings/market/types.js';
import { coinPic } from './walletPerpsPic.js';
import { perpsTestnet } from './walletPerpsFlag.js';
import { addCardSwipe } from './walletMarketBoard.js';
import { addHold } from './walletPeek.js';
import { listSkeleton } from '../lib/loader.js';

export type PerpFilter = 'favourites' | 'volume' | 'gainers' | 'losers' | 'fundingHigh' | 'fundingLow' | 'oi';

export const PERP_FILTERS: readonly { id: PerpFilter; label: string; tip: string }[] = [
  { id: 'favourites', label: '★', tip: 'Perps you have starred' },
  { id: 'volume', label: 'Volume', tip: 'Most traded in 24 hours' },
  { id: 'gainers', label: 'Gainers', tip: 'Biggest price rises in 24 hours' },
  { id: 'losers', label: 'Losers', tip: 'Biggest price falls in 24 hours' },
  { id: 'fundingHigh', label: 'Funding ▲', tip: 'Highest funding: longs pay shorts the most each hour' },
  { id: 'fundingLow', label: 'Funding ▼', tip: 'Lowest funding: shorts pay longs the most each hour' },
  { id: 'oi', label: 'Open interest', tip: 'Most money in open positions' },
];

/** Orders the markets for a filter. Gainers and Losers keep only markets that moved that way; markets missing the number go last. Pure. */
export function filterPerps(rows: readonly PerpMarket[], by: PerpFilter, favs: ReadonlySet<string> = new Set()): PerpMarket[] {
  const hi = (n: number | null): number => (n === null || !Number.isFinite(n) ? -Infinity : n);
  const lo = (n: number | null): number => (n === null || !Number.isFinite(n) ? Infinity : n);
  const out = [...rows];
  if (by === 'favourites') return out.filter((m) => favs.has(m.coin)).sort((a, b) => hi(b.volume24hUsd) - hi(a.volume24hUsd));
  if (by === 'volume') return out.sort((a, b) => hi(b.volume24hUsd) - hi(a.volume24hUsd));
  if (by === 'oi') return out.sort((a, b) => hi(b.openInterestUsd) - hi(a.openInterestUsd));
  if (by === 'gainers') return out.filter((m) => (m.change24h ?? 0) > 0).sort((a, b) => hi(b.change24h) - hi(a.change24h));
  if (by === 'losers') return out.filter((m) => (m.change24h ?? 0) < 0).sort((a, b) => lo(a.change24h) - lo(b.change24h));
  if (by === 'fundingHigh') return out.sort((a, b) => hi(b.fundingHourly) - hi(a.fundingHourly));
  return out.sort((a, b) => lo(a.fundingHourly) - lo(b.fundingHourly));
}

const FAV_KEY = 'aretia-perp-favourites';
/** Starred perps, kept on this device by coin name. */
export function perpFavourites(store: Pick<Storage, 'getItem' | 'setItem'> | null = (() => { try { return window.localStorage; } catch { return null; } })()): { has(coin: string): boolean; toggle(coin: string): boolean; all(): Set<string> } {
  const read = (): Set<string> => {
    try {
      const v = JSON.parse(store?.getItem(FAV_KEY) ?? '[]') as unknown;
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : []);
    } catch {
      return new Set();
    }
  };
  return {
    has: (coin) => read().has(coin),
    all: read,
    toggle(coin) {
      const s2 = read();
      const on = !s2.has(coin);
      if (on) s2.add(coin);
      else s2.delete(coin);
      try {
        store?.setItem(FAV_KEY, JSON.stringify([...s2]));
      } catch {
        // not kept
      }
      return on;
    },
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The line under a market's name: the number its filter is about first. */
export function perpSubLine(m: PerpMarket, by: PerpFilter): string {
  const f = fundingView(m.fundingHourly);
  const fund = f ? `Fund ${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : 'Fund —';
  const vol = `Vol ${compactUsd(m.volume24hUsd)}`;
  const oi = `OI ${compactUsd(m.openInterestUsd)}`;
  if (by === 'fundingHigh' || by === 'fundingLow') return `${fund} · ${vol}`;
  if (by === 'oi') return `${oi} · ${vol}`;
  return `${vol} · ${oi}`;
}

const tone = (n: number | null): 'up' | 'down' | 'flat' => (n === null || !Number.isFinite(n) || n === 0 ? 'flat' : n > 0 ? 'up' : 'down');
const pill = (n: number | null): string => (n === null || n === 0 ? formatChange(n) : n > 0 ? `▲ ${formatChange(n)}` : `▼ ${formatChange(n).replace('-', '')}`);

function perpCard(m: PerpMarket, by: PerpFilter, open: (coin: string) => void, favs: ReturnType<typeof perpFavourites>, onFavChange: () => void, hold?: (m: PerpMarket, from: HTMLElement) => void): HTMLElement {
  const t = tone(m.change24h);
  const c = el('div', `wapp-bd__card is-${t}`);
  c.setAttribute('role', 'button');
  c.tabIndex = 0;
  c.dataset.k = `perp:${m.coin}`;
  c.setAttribute('aria-label', `${m.coin} perpetual, price ${formatPrice(m.midPx ?? m.markPx)}, 24H ${formatChange(m.change24h)}`);
  c.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.wapp-bd__star')) return;
    open(m.coin);
  });
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open(m.coin);
    }
  });
  const sub = perpSubLine(m, by);
  const mid = el('div', 'wapp-bd__mid');
  const top = el('div', 'wapp-bd__top');
  top.append(el('strong', 'wapp-bd__sym', m.coin), el('span', 'wapp-bd__name', `${m.maxLeverage}x`));
  const subLine = el('span', 'wapp-bd__sub', sub);
  const ptitle = el('div', 'wapp-bd__ptitle');
  ptitle.append(el('strong', '', m.coin), el('span', 'wapp-bd__lev', `${m.maxLeverage}x`));
  const psub = el('div', 'wapp-bd__psub');
  psub.append(el('span', 'wapp-bd__pcap', sub));
  mid.append(top, subLine, ptitle, psub);
  const right = el('div', 'wapp-bd__right');
  right.append(el('span', 'wapp-bd__big', formatPrice(m.midPx ?? m.markPx)), el('span', `wapp-bd__chg is-${t}`, pill(m.change24h)));
  const pic = el('span', 'wapp-bd__pic');
  pic.append(coinPic(m.coin, 44));
  c.append(pic, mid, right);
  // The same star and swipes as a token card: left to trade (opens the market), right to star it.
  const star = el('button', `wapp-bd__star${favs.has(m.coin) ? ' is-on' : ''}`, favs.has(m.coin) ? '★' : '☆');
  star.type = 'button';
  star.setAttribute('aria-label', favs.has(m.coin) ? `Remove ${m.coin} from favourites` : `Add ${m.coin} to favourites`);
  star.addEventListener('click', (e) => {
    e.stopPropagation();
    const on = favs.toggle(m.coin);
    star.textContent = on ? '★' : '☆';
    star.classList.toggle('is-on', on);
    onFavChange();
  });
  c.append(star);
  if (hold) addHold(c, () => hold(m, c));
  addCardSwipe(c, {
    trade: () => open(m.coin),
    favourite: {
      toggle: () => {
        favs.toggle(m.coin);
        onFavChange();
      },
      has: () => favs.has(m.coin),
    },
  });
  return c;
}

export interface PerpsBoardOptions {
  /** The Tokens · Perps · Stocks switch, put in the list's heading as on the token board. */
  assets: HTMLElement;
  client?: HlClient;
  /** Opens one market; by default the Perpetual Market page for it. */
  open?: (coin: string) => void;
  /** Press and hold on a market: a quick look over the list (the Perps tab gives its own). */
  hold?: (m: PerpMarket, from: HTMLElement) => void;
}

/**
 * The last market list is kept on the device, so Perps draws at once when the app opens (it is read again straight after, since it
 * counts as old: `at` stays 0). One key per network (live or test). A day-old list is not shown.
 */
const STORE_KEY = (): string => `aretia:perps-markets:${perpsTestnet() ? 'test' : 'main'}`;
const STORE_MAX_AGE_MS = 24 * 60 * 60_000;
function storedMarkets(): PerpMarket[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY()) ?? 'null') as { at?: number; markets?: unknown } | null;
    if (!v || typeof v.at !== 'number' || Date.now() - v.at > STORE_MAX_AGE_MS || !Array.isArray(v.markets) || v.markets.length === 0) return null;
    return v.markets as PerpMarket[];
  } catch {
    return null;
  }
}
function storeMarkets(markets: PerpMarket[]): void {
  try {
    localStorage.setItem(STORE_KEY(), JSON.stringify({ at: Date.now(), markets }));
  } catch {
    // storage full or blocked: the list is simply read from the network next time
  }
}

let kept: { filter: PerpFilter; markets: PerpMarket[] | null; at: number } = { filter: 'volume', markets: storedMarkets(), at: 0 };
let loading: Promise<void> | null = null;
/** Markets read less than this long ago are shown as they are; older ones are shown at once and read again. */
const FRESH_MS = 30_000;

/** The markets read last (null before the first read). */
export const keptPerps = (): readonly PerpMarket[] | null => kept.markets;

/** The biggest movers over 24 hours, either way, among markets with real volume (at least $1M). Pure. */
export function topMovers(rows: readonly PerpMarket[], n = 6): PerpMarket[] {
  return rows
    .filter((m) => m.change24h !== null && Number.isFinite(m.change24h) && (m.volume24hUsd ?? 0) >= 1_000_000)
    .sort((a, b) => Math.abs(b.change24h ?? 0) - Math.abs(a.change24h ?? 0))
    .slice(0, n);
}

/** A row of cards for the biggest movers: the coin, its price and its change large, in the colour of the move. A card opens the market. */
export function moversStrip(rows: readonly PerpMarket[], open: (coin: string) => void, hold?: (m: PerpMarket, from: HTMLElement) => void): HTMLElement {
  const strip = el('div', 'wpp-movers');
  strip.setAttribute('role', 'list');
  strip.setAttribute('data-lenis-prevent', '');
  for (const m of topMovers(rows)) {
    const c = el('button', `wpp-mover is-${tone(m.change24h)}`);
    c.type = 'button';
    c.setAttribute('role', 'listitem');
    c.setAttribute('aria-label', `${m.coin}, ${formatPrice(m.midPx ?? m.markPx)}, ${formatChange(m.change24h)} in 24 hours`);
    const top = el('span', 'wpp-mover__top');
    top.append(coinPic(m.coin, 28), el('strong', '', m.coin));
    c.append(top, el('span', 'wpp-mover__px', formatPrice(m.midPx ?? m.markPx)), el('span', 'wpp-mover__chg', pill(m.change24h)));
    c.addEventListener('click', () => open(m.coin));
    if (hold) addHold(c, () => hold(m, c));
    strip.append(c);
  }
  return strip;
}

/** Home's Perps cards: the busiest markets, each with its name, 24-hour change, leverage and picture. A card opens the market. */
export function homePerpsCards(rows: readonly PerpMarket[], open: (coin: string) => void, n = 8): HTMLElement {
  const strip = el('div', 'wpp-movers wpp-hcards');
  strip.setAttribute('role', 'list');
  strip.setAttribute('data-lenis-prevent', '');
  const busiest = [...rows].sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).slice(0, n);
  for (const m of busiest) {
    const c = el('button', `wpp-hcard is-${tone(m.change24h)}`);
    c.type = 'button';
    c.setAttribute('role', 'listitem');
    c.setAttribute('aria-label', `${m.coin} perpetual, ${formatChange(m.change24h)} in 24 hours, up to ${m.maxLeverage}x`);
    const text = el('span', 'wpp-hcard__text');
    const line = el('span', 'wpp-hcard__line');
    line.append(el('span', 'wpp-hcard__chg', formatChange(m.change24h)), el('span', 'wpp-hcard__lev', `${m.maxLeverage}x`));
    text.append(el('strong', '', m.coin), line);
    c.append(text, coinPic(m.coin, 44));
    c.addEventListener('click', () => open(m.coin));
    strip.append(c);
  }
  return strip;
}

/** Reads Hyperliquid's markets into the kept list (once at a time). Markets calls it with the token lists, so Perps opens already filled. */
export function preloadPerps(client: HlClient = createHlClient({ testnet: perpsTestnet() })): Promise<void> {
  if (loading) return loading;
  if (kept.markets && Date.now() - kept.at < FRESH_MS) return Promise.resolve();
  loading = client
    .markets()
    .then((got) => {
      if (got.length === 0) return;
      kept.markets = got;
      kept.at = Date.now();
      storeMarkets(got);
    })
    .finally(() => (loading = null));
  return loading;
}

/** The perps list for Markets: filters, then one column of cards. Loads Hyperliquid's markets and redraws itself; the last list is kept for the next visit. */
export function perpsBoard(o: PerpsBoardOptions): HTMLElement {
  const client = o.client ?? createHlClient({ testnet: perpsTestnet() });
  const open = o.open ?? ((coin: string) => (location.hash = `#/perps/${encodeURIComponent(coin)}`));
  const root = el('div', 'wapp-perps');
  const favs = perpFavourites();
  const bar = el('div', 'wapp__seg wapp-perps__filters');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Perps filter');
  const board = el('div', 'wapp-bd wapp-bd--single');
  const col = el('section', 'wapp-bd__col');
  col.dataset.chain = 'perps';
  const head = el('header', 'wapp-bd__head');
  const logo = el('img', 'wapp-bd__chain');
  logo.src = '/assets/logo-mark.png';
  logo.alt = '';
  logo.width = 22;
  logo.height = 22;
  const count = el('span', 'wapp-bd__count', '');
  head.append(logo, el('h3', 'wapp-bd__title', 'Perps'), count, o.assets, el('span', 'wapp-bd__legend', 'PRICE · 24H'));
  const list = el('div', 'wapp-bd__list');
  list.setAttribute('data-lenis-prevent', '');
  col.append(head, list);
  board.append(col);
  // Your perps is reached from the Perps tab's own title row, so the list does not repeat it.
  root.append(bar, board);

  let failed = false;
  const drawBar = (): void => {
    bar.replaceChildren();
    for (const f of PERP_FILTERS) {
      const b = el('button', 'wapp__chip wapp__chip--btn', f.label);
      b.type = 'button';
      b.title = f.tip;
      b.dataset.perp = f.id;
      b.setAttribute('aria-pressed', String(kept.filter === f.id));
      b.addEventListener('click', () => {
        kept.filter = f.id;
        drawBar();
        drawList();
      });
      bar.append(b);
    }
  };
  const drawList = (): void => {
    list.replaceChildren();
    if (kept.markets === null) {
      count.textContent = '';
      // The same placeholder rows as the token list while Hyperliquid answers (usually already read with the tokens).
      list.append(failed ? el('p', 'wapp-bd__empty', 'The markets did not load. Trying again in a few seconds.') : listSkeleton(9, 'Loading perpetual markets'));
      return;
    }
    const rows = filterPerps(kept.markets, kept.filter, favs.all());
    count.textContent = String(rows.length);
    if (rows.length === 0) {
      list.append(el('p', 'wapp-bd__empty', kept.filter === 'favourites' ? 'No starred perps yet. Tap ☆ or swipe a market right to keep it here.' : 'No market fits this filter right now.'));
      return;
    }
    for (const m of rows) list.append(perpCard(m, kept.filter, open, favs, () => kept.filter === 'favourites' && drawList(), o.hold));
  };
  const load = async (): Promise<void> => {
    try {
      await preloadPerps(client);
      failed = false;
    } catch {
      failed = true;
      if (root.isConnected || kept.markets === null) setTimeout(() => void (root.isConnected && load()), 5000);
    }
    drawList();
  };
  drawBar();
  drawList();
  void load();
  // Kept fresh while on screen: read again every 30 seconds, drawn in place without a loading state.
  const tick = setInterval(() => {
    if (!root.isConnected) return clearInterval(tick);
    if (document.hidden) return;
    void preloadPerps(client).then(drawList, () => undefined);
  }, FRESH_MS);
  return root;
}

/** Forgets the kept list and filter (tests). */
export function resetPerpsBoard(): void {
  kept = { filter: 'volume', markets: null, at: 0 };
  loading = null;
}
