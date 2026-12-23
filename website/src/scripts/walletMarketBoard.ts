/**
 * The Markets board: four columns side by side, one per network, in the way pump.fun lays out its coin lists.
 * Solana, Ethereum, BNB Chain and a fourth for Base or Robinhood Chain. Each token is one compact card that carries the three
 * numbers that matter at a glance: market cap (large), the one-hour price change (a coloured pill) and the price. A card opens
 * the token. The columns hold the same tokens the table would show, in the same order, split by network.
 */
import type { ChainId } from '../swings/core/types.js';
import { compactUsd, formatAge, formatChange, formatPrice, type MarketRow } from '../swings/market/types.js';
import { marketLogo, tableRowKey } from './walletMarketTable.js';
import { verifiedBadge } from '../lib/verifiedBadge.js';
import { knownCap } from './walletMarketCap.js';
import { addLongPress } from './walletPeek.js';

export type FourthChain = 'base' | 'polygon' | 'robinhood';
export interface BoardColumn {
  /** The network this column shows. */
  chain: ChainId;
  title: string;
}

/** The three fixed columns, and the names of the two networks the fourth can show. */
export const FIXED_COLUMNS: readonly BoardColumn[] = [
  { chain: 'solana', title: 'Solana' },
  { chain: 'ethereum', title: 'Ethereum' },
  { chain: 'bnb', title: 'BNB Chain' },
];
export const FOURTH_TITLES: Readonly<Record<FourthChain, string>> = { base: 'Base', polygon: 'Polygon', robinhood: 'Robinhood' };
/** Base and Polygon joined the fourth column's switch (owner 2026-12-22), once the index read every pool on them. */
export const FOURTH_CHOICES: readonly FourthChain[] = ['base', 'polygon', 'robinhood'];
/** Column titles for every network a single board can show. */
const ALL_TITLES: Readonly<Partial<Record<ChainId, string>>> = { solana: 'Solana', ethereum: 'Ethereum', bnb: 'BNB Chain', polygon: 'Polygon', base: 'Base', robinhood: 'Robinhood' };

/** Every network the board can show, in the order it asks the index for them. */
export const BOARD_CHAINS: readonly ChainId[] = ['solana', 'ethereum', 'bnb', 'base', 'polygon', 'robinhood'];
/** The index serves 100 tokens a page; the board reads two pages of each network, so a column starts with 100 or more. */
export const BOARD_PAGE_SIZE = 100;
/** A column holding fewer tokens than this from the tab itself is filled up with the network's most liquid ones (the tab's own may be filtered a little more afterwards). */
export const BOARD_FILL_TO = 150;
/** Cards drawn at first in a column, and added each time its scroll gets near the end: a column of 500 tokens is not 500 elements until it is read that far. */
export const CHUNK = 50;
/** How many cards each column has drawn so far, kept across redraws so a refresh does not cut a column short under the reader. */
const drawnCount = new Map<string, number>();
let drawnFor = '';

/** Tokens drawn per column at most: all of them in practice, the column's own scroll reaches every one (the header count is what is in the list). */
export const PER_COLUMN = 10_000;

export interface BoardOptions {
  rows: readonly MarketRow[];
  fourth: FourthChain;
  onFourth(c: FourthChain): void;
  onOpen(row: MarketRow): void;
  /** Names the list on screen (tab and window): a different one starts every column again at its first screen of cards. */
  listKey?: string;
  /** True for a token added to fill a column that the current tab alone leaves short; it is listed under a divider, after the tab's own tokens. */
  isFill?(row: MarketRow): boolean;
  /** The key of the token on screen elsewhere (the selected one), to mark. */
  selectedKey?: string | null;
  favourites?: { has(row: MarketRow): boolean; toggle(row: MarketRow): void };
  /** Phones: one board instead of the four columns. 'all' lists every network's tokens together (the rows' own order); a network lists only its own. */
  single?: ChainId | 'all';
  /** Tokens · Perps · Stocks (walletMarketKinds.ts): beside the network name on a single board, above the columns otherwise. */
  assets?: HTMLElement;
  /** The single board's heading, when it is not the network's name (for example "Favourites"). */
  singleTitle?: string;
  /** The list on screen (Trending, Rising, New and so on), written at the right of the single board's heading, over the prices. */
  listLabel?: string;
  /** Swiping a card left (touch only) opens a trade for it; without this, a left swipe does nothing. */
  onTrade?(row: MarketRow): void;
}

/** How far a finger must travel sideways before a swipe counts. */
export const SWIPE_AT = 72;

/** A flick this fast (pixels per millisecond) counts even before SWIPE_AT, as long as it has moved FLICK_MIN. */
export const FLICK_SPEED = 0.6;
export const FLICK_MIN = 28;

/**
 * What a sideways swipe of `dx` pixels does: left trades, right favourites, a short move nothing. With the finger's speed at the end
 * (`v`, pixels per millisecond, signed), a quick flick the same way counts sooner, the way a flick works on iOS.
 */
export function swipeAction(dx: number, v = 0): 'trade' | 'favourite' | null {
  const flick = Math.abs(v) >= FLICK_SPEED && Math.abs(dx) >= FLICK_MIN && Math.sign(v) === Math.sign(dx);
  if (dx <= -SWIPE_AT || (flick && dx < 0)) return 'trade';
  if (dx >= SWIPE_AT || (flick && dx > 0)) return 'favourite';
  return null;
}

/** How far the card follows a finger `mx` pixels sideways: one to one, then with growing resistance past 110px (a rubber band). Pure. */
export function rubberBand(mx: number, free = 110, give = 0.55, dim = 320): number {
  const a = Math.abs(mx);
  if (a <= free) return mx;
  const over = a - free;
  return Math.sign(mx) * (free + (over * dim * give) / (dim + give * over));
}

/** Touch only: a card follows the finger sideways; let go past SWIPE_AT to trade (left) or add to watchlist (right). Scrolling up and down is untouched. */
function addSwipe(c: HTMLElement, r: MarketRow, o: BoardOptions): void {
  if (!o.onTrade && !o.favourites) return;
  const fav = o.favourites;
  addCardSwipe(c, {
    ...(o.onTrade ? { trade: () => o.onTrade!(r) } : {}),
    ...(fav ? { favourite: { toggle: () => fav.toggle(r), has: () => fav.has(r) } } : {}),
  });
}

/** How many cards a finger is dragging right now: a list is not redrawn under a swipe (the card would be thrown away mid-drag). */
let swiping = 0;
export const swipeInProgress = (): boolean => swiping > 0;

/**
 * Swipe on a list card, as on the token board: left for Trade, right for Favourite, with the label drawn in the uncovered space, a tick at
 * the threshold and a spring back. Used by the token board and the perps list (walletPerpsInline.ts).
 */
export function addCardSwipe(c: HTMLElement, o: { trade?: () => void; favourite?: { toggle: () => void; has: () => boolean } }): void {
  if (!o.trade && !o.favourite) return;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let active = false;
  let swallowClick = false;
  let ready = false;
  // The last few positions and times, for the finger's speed when it lets go.
  let trail: [number, number][] = [];
  c.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    startX = e.clientX;
    startY = e.clientY;
    dx = 0;
    ready = false;
    trail = [[e.clientX, e.timeStamp]];
    if (!active) swiping++;
    active = true;
    c.style.transition = 'none';
  });
  c.addEventListener('pointermove', (e) => {
    // Once the quick look is open, the finger no longer drags the card.
    if (!active || document.querySelector('.wapp-peek')) return;
    const mx = e.clientX - startX;
    // A mostly vertical move is a scroll: let it go.
    if (Math.abs(mx) < 8 || Math.abs(mx) < Math.abs(e.clientY - startY)) return;
    dx = rubberBand(mx);
    trail.push([e.clientX, e.timeStamp]);
    if (trail.length > 5) trail.shift();
    c.style.transform = `translate3d(${dx}px, 0, 0)`;
    // How much space the card has uncovered: the Trade or Favourite label is drawn there, not over the card (wallet/index.astro).
    c.style.setProperty('--swipe-gap', `${Math.abs(dx)}px`);
    const act = swipeAction(dx);
    c.dataset.swipe = dx < 0 ? 'trade' : 'favourite';
    c.classList.toggle('is-swipe-ready', act !== null);
    // A light tick the moment the swipe would count, as iOS does at a threshold.
    if ((act !== null) !== ready) {
      ready = act !== null;
      if (ready) {
        try {
          navigator.vibrate?.(8);
        } catch {
          // no vibration here
        }
      }
    }
  });
  const end = (): void => {
    if (!active) return;
    active = false;
    swiping = Math.max(0, swiping - 1);
    const first = trail[0];
    const last = trail[trail.length - 1];
    const v = first && last && last[1] > first[1] ? (last[0] - first[0]) / (last[1] - first[1]) : 0;
    const act = swipeAction(dx, v);
    // The card springs back on iOS's curve instead of jumping.
    c.style.transition = 'transform 360ms cubic-bezier(0.32, 0.72, 0, 1)';
    c.style.transform = '';
    c.style.removeProperty('--swipe-gap');
    c.classList.remove('is-swipe-ready');
    delete c.dataset.swipe;
    if (Math.abs(dx) > 8) swallowClick = true;
    if (act === 'trade' && o.trade) o.trade();
    else if (act === 'favourite' && o.favourite) {
      o.favourite.toggle();
      const star = c.querySelector<HTMLElement>('.wapp-bd__star');
      if (star) {
        star.textContent = o.favourite.has() ? '★' : '☆';
        star.classList.toggle('is-on', o.favourite.has());
      }
    }
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  // The click that follows a swipe is not a tap on the card.
  c.addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The rows of one network, in the order they came, with those that carry no price or market cap last so a card is never mostly dashes. */
export function columnRows(rows: readonly MarketRow[], chain: ChainId): MarketRow[] {
  return withPriceFirst(rows.filter((r) => r.chain === chain));
}

/** The rows in the order they came, those with a price and a market cap first. */
export function withPriceFirst(rows: readonly MarketRow[]): MarketRow[] {
  const full = (r: MarketRow): boolean => r.priceUsd !== null && r.capUsd !== null;
  return [...rows.filter(full), ...rows.filter((r) => !full(r))];
}

/** Which fourth network to open on: the chosen one, unless it has nothing and another choice has something. */
export function pickFourth(rows: readonly MarketRow[], chosen: FourthChain): FourthChain {
  if (columnRows(rows, chosen).length > 0) return chosen;
  return FOURTH_CHOICES.find((c) => c !== chosen && columnRows(rows, c).length > 0) ?? chosen;
}

/** The key the live stream knows a row's pool by. */
export const poolKey = (r: Pick<MarketRow, 'chain' | 'pool'>): string => `${r.chain}:${r.chain === 'solana' ? r.pool : r.pool.toLowerCase()}`;

/** The windows tried, in order, for the pill: the hour first, then the shorter and the longer ones, whichever the source has. */
const WINDOWS = [['h1', '1H'], ['m5', '5M'], ['h6', '6H'], ['h24', '24H']] as const;
export type ChangeKey = (typeof WINDOWS)[number][0];

/** The price change the card shows: the one-hour change, or the 5-minute, 6-hour or 24-hour one when the hour is not available. Null value when none is. */
export function pillChange(c: MarketRow['change']): { key: ChangeKey; label: string; value: number | null } {
  for (const [key, label] of WINDOWS) {
    const v = c[key];
    if (v !== null && v !== undefined && Number.isFinite(v)) return { key, label, value: v };
  }
  return { key: 'h1', label: '1H', value: null };
}

/** The pill's words: an arrow and the figure, and the window's name when it is not the hour. */
export function pillText(p: { label: string; value: number | null }): string {
  const v = p.value;
  const body = v === null || v === 0 ? formatChange(v) : v > 0 ? `▲ ${formatChange(v)}` : `▼ ${formatChange(v).replace('-', '')}`;
  return v === null || p.label === '1H' ? body : `${p.label} ${body}`;
}

function changeTone(n: number | null): 'up' | 'down' | 'flat' {
  return n === null || !Number.isFinite(n) || n === 0 ? 'flat' : n > 0 ? 'up' : 'down';
}

// The last price each row was drawn with: a row whose price moved since flashes green or red once (immediate feedback that the
// board is live, which people read as trustworthy), then settles. Only the price cell flashes, briefly, and not at all with reduced motion.
const lastPrice = new Map<string, number>();

// Keyboard on the board (computers): arrows or j / k move between rows, left / right between columns, Enter opens, b buys.
let boardKeys = false;
function installBoardKeys(): void {
  if (boardKeys) return;
  boardKeys = true;
  document.addEventListener('keydown', (e) => {
    const cardEl = (e.target as HTMLElement | null)?.closest?.('.wapp-bd__card') as HTMLElement | null;
    if (!cardEl || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const list = [...(cardEl.parentElement?.querySelectorAll<HTMLElement>(':scope > .wapp-bd__card') ?? [])];
    const i = list.indexOf(cardEl);
    let next: HTMLElement | undefined;
    if (k === 'ArrowDown' || k === 'j') next = list[i + 1];
    else if (k === 'ArrowUp' || k === 'k') next = list[i - 1];
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const cols = [...document.querySelectorAll<HTMLElement>('.wapp-bd__col')];
      const col = cardEl.closest('.wapp-bd__col') as HTMLElement | null;
      const other = cols[cols.indexOf(col!) + (k === 'ArrowRight' ? 1 : -1)];
      const rows = other ? [...other.querySelectorAll<HTMLElement>('.wapp-bd__card')] : [];
      next = rows[Math.min(i, rows.length - 1)];
    } else if (k === 'b') {
      cardEl.querySelector<HTMLButtonElement>('.wapp-bd__quick')?.click();
      e.preventDefault();
      return;
    }
    if (next) {
      e.preventDefault();
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
    }
  });
}

function card(r: MarketRow, o: BoardOptions): HTMLElement {
  const pill = pillChange(r.change);
  const tone = changeTone(pill.value);
  // A card the index gave no market cap is filled from an earlier answer of the outside source when there is one, and is marked so the board asks for the rest.
  const earlier = knownCap(r);
  const capNow = r.capUsd ?? earlier?.capUsd ?? null;
  const c = el('div', `wapp-bd__card is-${tone}${capNow === null ? ' is-nocap' : ''}`);
  c.setAttribute('role', 'button');
  c.tabIndex = 0;
  c.dataset.k = tableRowKey(r);
  if (r.pool) c.dataset.pool = poolKey(r);
  c.setAttribute('aria-label', `${r.symbol}, price ${formatPrice(r.priceUsd)}, ${pill.label} ${formatChange(pill.value)}, market cap ${compactUsd(r.capUsd)}`);
  const open = (): void => o.onOpen(r);
  c.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.wapp-bd__star')) return;
    open();
  });
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });

  // Two short lines: symbol and name above the market cap on the left; the price (large) above the price change on the right.
  const mid = el('div', 'wapp-bd__mid');
  const top = el('div', 'wapp-bd__top');
  const check = verifiedBadge(r.chain, r.address, { plain: true });
  top.append(el('strong', 'wapp-bd__sym', r.symbol), ...(check ? [check] : []), el('span', 'wapp-bd__name', r.name));
  const subLine = el('span', 'wapp-bd__sub');
  const capEl = el('span', 'wapp-bd__cap', compactUsd(capNow));
  capEl.title = (r.capUsd !== null ? r.capIsFdv : earlier?.isFdv) ? 'Market cap (fully diluted: price times total supply)' : 'Market cap';
  subLine.append(el('span', 'wapp-bd__mc', 'MC '), capEl);
  // Phones (wallet/index.astro): the token's name large with a NEW tag for a pool under a day old, then its ticker, its age (a
  // sprout, greener the younger it is) and the market cap underneath. Wider screens keep the compact line above.
  const fresh = r.ageMs !== null && r.ageMs < 86_400_000;
  const ptitle = el('div', 'wapp-bd__ptitle');
  ptitle.append(el('strong', '', r.name && r.name.toLowerCase() !== r.symbol.toLowerCase() ? r.name : r.symbol));
  if (fresh) ptitle.append(el('span', 'wapp-bd__new', 'NEW'));
  const psub = el('div', 'wapp-bd__psub');
  psub.append(el('span', 'wapp-bd__ptick', r.symbol));
  if (r.ageMs !== null) {
    const age = el('span', `wapp-bd__age${r.ageMs < 3_600_000 ? ' is-hour' : fresh ? ' is-day' : ''}`, formatAge(r.ageMs));
    age.title = 'Pool age';
    psub.append(age);
  }
  const pcap = el('span', 'wapp-bd__pcap', `MC ${compactUsd(capNow)}`);
  psub.append(pcap);
  mid.append(top, subLine, ptitle, psub);

  const right = el('div', 'wapp-bd__right');
  const big = el('span', 'wapp-bd__big', formatPrice(r.priceUsd));
  big.title = 'Price';
  const chg = el('span', `wapp-bd__chg is-${tone}`, pillText(pill));
  chg.title = `Price change over ${pill.label === '1H' ? 'the last hour' : pill.label === '5M' ? 'the last 5 minutes' : pill.label === '6H' ? 'the last 6 hours' : 'the last 24 hours'}`;
  right.append(big, chg);
  const pk = tableRowKey(r);
  const was = lastPrice.get(pk);
  if (r.priceUsd !== null && r.priceUsd > 0) {
    if (was !== undefined && was !== r.priceUsd) big.classList.add(r.priceUsd > was ? 'is-tick-up' : 'is-tick-down');
    lastPrice.set(pk, r.priceUsd);
    if (lastPrice.size > 5000) lastPrice.delete(lastPrice.keys().next().value as string);
  }

  // The token's picture with its network's logo in the corner (the badge shows on phones).
  const pic = el('span', 'wapp-bd__pic');
  const badge = el('img', 'wapp-bd__netbadge');
  badge.src = `/assets/chains/${r.chain}.png`;
  badge.alt = '';
  pic.append(marketLogo(r), badge);
  c.append(pic, mid, right);
  installBoardKeys();
  // Computers: a Buy button shows on the row the pointer is over, so buying takes one click from the list (no detour through the page).
  if (o.onTrade) {
    const trade = o.onTrade;
    const buy = el('button', 'wapp-bd__quick', 'Buy');
    buy.type = 'button';
    buy.setAttribute('aria-label', `Buy ${r.symbol}`);
    buy.addEventListener('click', (e) => {
      e.stopPropagation();
      trade(r);
    });
    c.append(buy);
  }
  addSwipe(c, r, o);
  // Press and hold: a quick look at the token over the list (walletPeek.ts).
  addLongPress(c, r, { open: o.onOpen, ...(o.onTrade ? { trade: o.onTrade } : {}), ...(o.favourites ? { favourites: o.favourites } : {}) });
  if (o.favourites) {
    const fav = o.favourites;
    const star = el('button', `wapp-bd__star${fav.has(r) ? ' is-on' : ''}`, fav.has(r) ? '★' : '☆');
    star.type = 'button';
    star.setAttribute('aria-label', fav.has(r) ? `Remove ${r.symbol} from watchlist` : `Add ${r.symbol} to watchlist`);
    star.addEventListener('click', () => fav.toggle(r));
    c.append(star);
  }
  return c;
}

function column(title: string, chain: ChainId | 'all', rows: readonly MarketRow[], o: BoardOptions, switcher?: HTMLElement): HTMLElement {
  const col = el('section', 'wapp-bd__col');
  col.dataset.chain = chain;
  const head = el('header', 'wapp-bd__head');
  const logo = el('img', 'wapp-bd__chain');
  logo.src = chain === 'all' ? '/assets/logo-mark.png' : `/assets/chains/${chain}.png`;
  logo.alt = '';
  logo.width = 22;
  logo.height = 22;
  head.append(logo, el('h3', 'wapp-bd__title', title), el('span', 'wapp-bd__count', String(rows.length)));
  if (o.single && o.assets) head.append(o.assets);
  head.append(el('span', 'wapp-bd__legend', 'PRICE · CHANGE'));
  if (o.single && o.listLabel) head.append(el('span', 'wapp-bd__kind', o.listLabel));
  if (switcher) head.append(switcher);
  col.append(head);
  const list = el('div', 'wapp-bd__list');
  // The page scrolls smoothly through a library that takes the mouse wheel for itself; this tells it to leave a column alone, so the wheel moves the column.
  list.setAttribute('data-lenis-prevent', '');
  // An empty column shows placeholder rows while its tokens load (owner 2026-12-13: no "no tokens" note).
  if (rows.length === 0) {
    list.setAttribute('aria-busy', 'true');
    list.setAttribute('aria-label', `Loading ${title} tokens`);
    for (let i = 0; i < 8; i++) {
      const sk = el('div', 'wapp-bd__skel');
      sk.setAttribute('aria-hidden', 'true');
      sk.append(el('span', 'wapp-bd__skel-pic'), el('span', 'wapp-bd__skel-lines'), el('span', 'wapp-bd__skel-right'));
      list.append(sk);
    }
  }
  const fill = o.isFill;
  const own = fill ? rows.filter((r) => !fill(r)) : rows;
  const extra = fill ? rows.filter((r) => fill(r)) : [];
  const ordered = [...own.slice(0, PER_COLUMN), ...extra.slice(0, Math.max(0, PER_COLUMN - own.length))];
  const fillAt = fill ? ordered.findIndex((r) => fill(r)) : -1;
  const start = Math.min(ordered.length, Math.max(CHUNK, drawnCount.get(chain) ?? 0));
  const draw = (from: number, to: number): void => {
    for (let i = from; i < to; i++) {
      if (i === fillAt) list.append(el('p', 'wapp-bd__divider', `More on ${title}, by liquidity`));
      list.append(card(ordered[i]!, o));
    }
    drawnCount.set(chain, to);
  };
  draw(0, start);
  if (start < ordered.length && typeof IntersectionObserver !== 'undefined') {
    // The next cards are added when the end of what is drawn comes within a few screens of the top of the column's view.
    const sentinel = el('div', 'wapp-bd__sentinel');
    list.append(sentinel);
    let next = start;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      const to = Math.min(ordered.length, next + CHUNK);
      sentinel.remove();
      draw(next, to);
      next = to;
      if (next < ordered.length) list.append(sentinel);
      else io.disconnect();
    }, { root: list, rootMargin: '600px 0px' });
    io.observe(sentinel);
  } else if (start < ordered.length) {
    draw(start, ordered.length);
  }
  col.append(list);
  return col;
}

export function marketBoard(o: BoardOptions): HTMLElement {
  const key = o.listKey ?? '';
  if (key !== drawnFor) {
    drawnFor = key;
    drawnCount.clear();
  }
  const board = el('div', 'wapp-bd');
  if (o.single) {
    // One board: every network together under the Aretia mark, or the one network picked in the network row.
    board.classList.add('wapp-bd--single');
    const title = o.singleTitle ?? (o.single === 'all' ? 'All networks' : (ALL_TITLES[o.single] ?? o.single));
    const rows = o.single === 'all' ? withPriceFirst(o.rows) : columnRows(o.rows, o.single);
    board.append(column(title, o.single, rows, o));
    return board;
  }
  if (o.assets) {
    o.assets.classList.add('wapp-asset--board');
    board.append(o.assets);
  }
  for (const c of FIXED_COLUMNS) board.append(column(c.title, c.chain, columnRows(o.rows, c.chain), o));
  const fourth = pickFourth(o.rows, o.fourth);
  const sw = FOURTH_CHOICES.length > 1 ? el('div', 'wapp-bd__switch') : undefined;
  sw?.setAttribute('role', 'group');
  sw?.setAttribute('aria-label', 'Fourth network');
  for (const c of sw ? FOURTH_CHOICES : []) {
    const b = el('button', '', FOURTH_TITLES[c]);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(c === fourth));
    b.addEventListener('click', () => o.onFourth(c));
    sw?.append(b);
  }
  board.append(column(FOURTH_TITLES[fourth], fourth, columnRows(o.rows, fourth), o, sw));
  return board;
}

const tickTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
/**
 * Flashes every moved price at once. The flash restarts by taking its class off, letting the page lay out, and putting it back; done for
 * all the cards together, the page is laid out once, not once per card (2026-12-20, speed).
 */
function flashAll(list: readonly [Element, 'up' | 'down'][]): void {
  if (list.length === 0) return;
  for (const [e] of list) e.classList.remove('is-tick-up', 'is-tick-down');
  void (list[0]![0] as HTMLElement).offsetWidth;
  for (const [e, dir] of list) {
    e.classList.add(`is-tick-${dir}`);
    clearTimeout(tickTimers.get(e));
    tickTimers.set(e, setTimeout(() => e.classList.remove('is-tick-up', 'is-tick-down'), 700));
  }
}

/** Writes fresh numbers (from the live stream) into the cards already on screen, with a brief green or red flash on a price that moved. */
export function updateBoardCards(board: ParentNode, rows: readonly MarketRow[], before?: ReadonlyMap<string, MarketRow>): void {
  const byKey = new Map<string, HTMLElement>();
  for (const card of board.querySelectorAll<HTMLElement>('.wapp-bd__card[data-k]')) byKey.set(card.dataset.k!, card);
  const flashes: [Element, 'up' | 'down'][] = [];
  for (const r of rows) {
    const k = tableRowKey(r);
    const c = byKey.get(k);
    if (!c) continue;
    const prev = before?.get(k);
    const price = c.querySelector('.wapp-bd__big');
    const next = formatPrice(r.priceUsd);
    if (price && price.textContent !== next) {
      price.textContent = next;
      if (prev && prev.priceUsd !== null && r.priceUsd !== null && r.priceUsd !== prev.priceUsd) flashes.push([price, r.priceUsd > prev.priceUsd ? 'up' : 'down']);
    }
    const cap = c.querySelector('.wapp-bd__cap');
    const capNow = r.capUsd ?? knownCap(r)?.capUsd ?? null;
    if (cap && cap.textContent !== compactUsd(capNow)) cap.textContent = compactUsd(capNow);
    const pcap = c.querySelector('.wapp-bd__pcap');
    if (pcap && pcap.textContent !== `MC ${compactUsd(capNow)}`) pcap.textContent = `MC ${compactUsd(capNow)}`;
    if (capNow !== null) c.classList.remove('is-nocap');
    const chg = c.querySelector<HTMLElement>('.wapp-bd__chg');
    if (chg) {
      const pill = pillChange(r.change);
      const tone = changeTone(pill.value);
      const text = pillText(pill);
      if (chg.textContent !== text) chg.textContent = text;
      chg.className = `wapp-bd__chg is-${tone}`;
      c.classList.remove('is-up', 'is-down', 'is-flat');
      c.classList.add(`is-${tone}`);
    }
  }
  flashAll(flashes);
}

/**
 * Names to `onKeys` the pools whose cards are on screen, as they scroll in and out of their column (the stream follows at most 100 pools, so only the
 * visible ones are named). Returns a function that stops watching.
 */
export function observeBoard(board: HTMLElement, onKeys: (keys: string[]) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onKeys([...board.querySelectorAll<HTMLElement>('.wapp-bd__card[data-pool]')].slice(0, 100).map((c) => c.dataset.pool!));
    return () => undefined;
  }
  const visible = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => onKeys([...visible].slice(0, 100)), 150);
  };
  const observers = [...board.querySelectorAll<HTMLElement>('.wapp-bd__list')].map((list) => {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const k = (e.target as HTMLElement).dataset.pool;
        if (!k) continue;
        if (e.isIntersecting) visible.add(k);
        else visible.delete(k);
      }
      push();
        // The screen, not the column: on a phone the page scrolls and every card is inside its column (owner 2026-12-23). The screen
    // still clips by the column when the column scrolls itself.
    }, { root: null });
    list.querySelectorAll('.wapp-bd__card[data-pool]').forEach((c) => io.observe(c));
    // Cards the column adds as it is scrolled are watched too.
    const mo = new MutationObserver((muts) => {
      for (const mu of muts) mu.addedNodes.forEach((n) => { if (n instanceof HTMLElement && n.matches('.wapp-bd__card[data-pool]')) io.observe(n); });
    });
    mo.observe(list, { childList: true });
    return { disconnect: () => { io.disconnect(); mo.disconnect(); } };
  });
  return () => {
    clearTimeout(timer);
    observers.forEach((o) => o.disconnect());
  };
}

/**
 * Names to `onKeys` the cards without a market cap that are on screen (their row keys), as columns scroll; the board asks the outside source for just
 * those. Returns a function that stops watching.
 */
export function observeMissingCaps(board: HTMLElement, onKeys: (keys: string[]) => void): () => void {
  const pick = (): string[] => [...board.querySelectorAll<HTMLElement>('.wapp-bd__card.is-nocap')].map((c) => c.dataset.k ?? '').filter(Boolean);
  if (typeof IntersectionObserver === 'undefined') {
    onKeys(pick().slice(0, 60));
    return () => undefined;
  }
  const visible = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => onKeys([...visible].slice(0, 90)), 250);
  };
  const observers = [...board.querySelectorAll<HTMLElement>('.wapp-bd__list')].map((list) => {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const el2 = e.target as HTMLElement;
        const k = el2.dataset.k;
        if (!k) continue;
        if (e.isIntersecting && el2.classList.contains('is-nocap')) visible.add(k);
        else visible.delete(k);
      }
      push();
    }, { root: null, rootMargin: '200px 0px' });
    list.querySelectorAll('.wapp-bd__card.is-nocap').forEach((c) => io.observe(c));
    const mo = new MutationObserver((muts) => {
      for (const mu of muts) mu.addedNodes.forEach((n) => { if (n instanceof HTMLElement && n.matches('.wapp-bd__card.is-nocap')) io.observe(n); });
    });
    mo.observe(list, { childList: true });
    return { disconnect: () => { io.disconnect(); mo.disconnect(); } };
  });
  return () => {
    clearTimeout(timer);
    observers.forEach((o) => o.disconnect());
  };
}

/**
 * The cards on screen right now: inside their column's view, with that column on the page's screen. `keys()` reads them at the moment it is called
 * (the price refresh asks for these once a second) by looking at each column's scroll position and the heights of its cards, so it needs no
 * observers and works the same whether or not the browser reports intersections. `stop()` is kept so the caller can end its watching in one way.
 */
/** The span of a column's content (from its top) that is on screen: inside its own scroll view and inside the window. Pure. */
export function visibleSpan(scrollTop: number, clientHeight: number, rectTop: number, windowHeight: number): { top: number; bottom: number } {
  return { top: Math.max(scrollTop, scrollTop - rectTop), bottom: Math.min(scrollTop + clientHeight, scrollTop - rectTop + windowHeight) };
}

export function observeVisibleCards(board: HTMLElement): { keys(): string[]; stop(): void } {
  return {
    keys: () => {
      const out: string[] = [];
      for (const list of board.querySelectorAll<HTMLElement>('.wapp-bd__list')) {
        const rect = list.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
        // The part of the column inside both its own view and the screen. On a phone the whole page scrolls and the column is as tall as all its
        // cards, so its own view alone would count every card as on screen (owner 2026-12-23: Discover lagged while scrolling, with hundreds
        // of cards asked for and redrawn every second).
        const { top, bottom } = visibleSpan(list.scrollTop, list.clientHeight, rect.top, window.innerHeight);
        const cards = [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains('wapp-bd__card'));
        const base = list.offsetTop;
        // Cards are in order down the column: find the first that reaches the span, then read on until one starts below it.
        let lo = 0;
        let hi = cards.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          const c = cards[mid]!;
          if (c.offsetTop - base + c.offsetHeight <= top) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < cards.length; i++) {
          const c = cards[i]!;
          const y = c.offsetTop - base;
          if (y >= bottom) break;
          if (y + c.offsetHeight > top && c.dataset.k) out.push(c.dataset.k);
        }
      }
      return out;
    },
    stop: () => undefined,
  };
}

/**
 * Takes cards out of the board in place (a token whose on-chain check just rated it risky, with risky tokens hidden) and lowers each column's count,
 * instead of drawing the whole board again for every rating that finishes. Returns how many cards were taken out.
 */
export function hideBoardCards(board: ParentNode, keys: readonly string[]): number {
  const removed = new Map<HTMLElement, number>();
  let total = 0;
  for (const k of keys) {
    const c = board.querySelector<HTMLElement>(`.wapp-bd__card[data-k="${CSS.escape(k)}"]`);
    if (!c) continue;
    const col = c.closest<HTMLElement>('.wapp-bd__col');
    c.remove();
    total++;
    if (col) removed.set(col, (removed.get(col) ?? 0) + 1);
  }
  for (const [col, n] of removed) {
    const count = col.querySelector('.wapp-bd__count');
    const now = Number(count?.textContent);
    if (count && Number.isFinite(now)) count.textContent = String(Math.max(0, now - n));
  }
  return total;
}
