/**
 * Perps shown inside Markets: when Perps is chosen in the Tokens · Perps · Stocks switch, the list under the switch becomes Hyperliquid's
 * perpetual markets, drawn as the same cards as the token board, with its own filters (Volume, Gainers, Losers, Funding high and low, Open
 * interest) in place of the token list icons. A card opens that market on the Perpetual Market page.
 */
import { createHlClient, fundingView, type HlClient, type PerpMarket } from '../swings/perps/hyperliquid.js';
import { compactUsd, formatChange, formatPrice } from '../swings/market/types.js';
import { coinPic } from './walletPerpsPic.js';
import { perpsTestnet } from './walletPerpsFlag.js';

export type PerpFilter = 'volume' | 'gainers' | 'losers' | 'fundingHigh' | 'fundingLow' | 'oi';

export const PERP_FILTERS: readonly { id: PerpFilter; label: string; tip: string }[] = [
  { id: 'volume', label: 'Volume', tip: 'Most traded in 24 hours' },
  { id: 'gainers', label: 'Gainers', tip: 'Biggest price rises in 24 hours' },
  { id: 'losers', label: 'Losers', tip: 'Biggest price falls in 24 hours' },
  { id: 'fundingHigh', label: 'Funding ▲', tip: 'Highest funding: longs pay shorts the most each hour' },
  { id: 'fundingLow', label: 'Funding ▼', tip: 'Lowest funding: shorts pay longs the most each hour' },
  { id: 'oi', label: 'Open interest', tip: 'Most money in open positions' },
];

/** Orders the markets for a filter. Gainers and Losers keep only markets that moved that way; markets missing the number go last. Pure. */
export function filterPerps(rows: readonly PerpMarket[], by: PerpFilter): PerpMarket[] {
  const hi = (n: number | null): number => (n === null || !Number.isFinite(n) ? -Infinity : n);
  const lo = (n: number | null): number => (n === null || !Number.isFinite(n) ? Infinity : n);
  const out = [...rows];
  if (by === 'volume') return out.sort((a, b) => hi(b.volume24hUsd) - hi(a.volume24hUsd));
  if (by === 'oi') return out.sort((a, b) => hi(b.openInterestUsd) - hi(a.openInterestUsd));
  if (by === 'gainers') return out.filter((m) => (m.change24h ?? 0) > 0).sort((a, b) => hi(b.change24h) - hi(a.change24h));
  if (by === 'losers') return out.filter((m) => (m.change24h ?? 0) < 0).sort((a, b) => lo(a.change24h) - lo(b.change24h));
  if (by === 'fundingHigh') return out.sort((a, b) => hi(b.fundingHourly) - hi(a.fundingHourly));
  return out.sort((a, b) => lo(a.fundingHourly) - lo(b.fundingHourly));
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

function perpCard(m: PerpMarket, by: PerpFilter, open: (coin: string) => void): HTMLElement {
  const t = tone(m.change24h);
  const c = el('div', `wapp-bd__card is-${t}`);
  c.setAttribute('role', 'button');
  c.tabIndex = 0;
  c.dataset.k = `perp:${m.coin}`;
  c.setAttribute('aria-label', `${m.coin} perpetual, price ${formatPrice(m.midPx ?? m.markPx)}, 24H ${formatChange(m.change24h)}`);
  c.addEventListener('click', () => open(m.coin));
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
  return c;
}

export interface PerpsBoardOptions {
  /** The Tokens · Perps · Stocks switch, put in the list's heading as on the token board. */
  assets: HTMLElement;
  client?: HlClient;
  /** Opens one market; by default the Perpetual Market page for it. */
  open?: (coin: string) => void;
}

let kept: { filter: PerpFilter; markets: PerpMarket[] | null } = { filter: 'volume', markets: null };

/** The perps list for Markets: filters, then one column of cards. Loads Hyperliquid's markets and redraws itself; the last list is kept for the next visit. */
export function perpsBoard(o: PerpsBoardOptions): HTMLElement {
  const client = o.client ?? createHlClient({ testnet: perpsTestnet() });
  const open = o.open ?? ((coin: string) => (location.hash = `#/perps/${encodeURIComponent(coin)}`));
  const root = el('div', 'wapp-perps');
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
      list.append(el('p', 'wapp-bd__empty', failed ? 'Hyperliquid did not answer. Trying again in a few seconds.' : 'Loading perpetual markets…'));
      return;
    }
    const rows = filterPerps(kept.markets, kept.filter);
    count.textContent = String(rows.length);
    if (rows.length === 0) {
      list.append(el('p', 'wapp-bd__empty', 'No market fits this filter right now.'));
      return;
    }
    for (const m of rows) list.append(perpCard(m, kept.filter, open));
  };
  const load = async (): Promise<void> => {
    try {
      const got = await client.markets();
      kept.markets = got;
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
  return root;
}

/** Forgets the kept list and filter (tests). */
export function resetPerpsBoard(): void {
  kept = { filter: 'volume', markets: null };
}
