/**
 * Perps on a wide screen (the website on a computer, not the phone app): every market in one sortable table, like an exchange's
 * market list, with a Trade button per row. The trading screen itself is laid out in walletPerps.ts (openDetail, when isDeskPerps()).
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { fundingView, type PerpMarket } from '../swings/perps/hyperliquid.js';
import { coinPic } from './walletPerpsPic';
import { perpFavourites } from './walletPerpsInline';

/** Wide screen and not inside the phone app. */
export function isDeskPerps(): boolean {
  const native = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() ?? false;
  return !native && window.matchMedia('(min-width: 1081px)').matches;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const pct = (n: number | null, dp = 2): string => (n === null ? '–' : `${n >= 0 ? '+' : ''}${n.toFixed(dp)}%`);

export type DeskSortKey = 'coin' | 'price' | 'change' | 'volume' | 'oi' | 'funding' | 'lev';
type Col = { key: DeskSortKey; label: string; value: (m: PerpMarket) => number | string | null; align?: 'end' };
const COLS: Col[] = [
  { key: 'coin', label: 'Trading pairs', value: (m) => m.coin },
  { key: 'price', label: 'Last price', value: (m) => m.midPx ?? m.markPx, align: 'end' },
  { key: 'change', label: '24H change %', value: (m) => m.change24h, align: 'end' },
  { key: 'volume', label: '24H volume', value: (m) => m.volume24hUsd, align: 'end' },
  { key: 'oi', label: 'Open interest', value: (m) => m.openInterestUsd, align: 'end' },
  { key: 'funding', label: 'Funding 1h', value: (m) => m.fundingHourly, align: 'end' },
  { key: 'lev', label: 'Max leverage', value: (m) => m.maxLeverage, align: 'end' },
];

/** Sorts rows by a column; names A→Z first, numbers largest first, empty values last. Pure. */
export function deskSort(rows: readonly PerpMarket[], key: DeskSortKey, desc: boolean): PerpMarket[] {
  const col = COLS.find((c) => c.key === key)!;
  return [...rows].sort((a, b) => {
    const x = col.value(a);
    const y = col.value(b);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    const d = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return desc ? -d : d;
  });
}

export interface DeskTableOptions {
  rows: () => readonly PerpMarket[] | null;
  open: (coin: string) => void;
  /** Called with each row's price cell, so live prices can be written into it. */
  priceCell: (coin: string, cell: HTMLElement) => void;
}

/** The markets table with a search box, a favourites switch and sortable headings. */
export function deskTable(o: DeskTableOptions): HTMLElement & { redraw(): void } {
  const favs = perpFavourites();
  let key: DeskSortKey = 'volume';
  let desc = true;
  let query = '';
  let onlyFavs = false;

  const wrap = el('section', 'wpd-markets');
  const tools = el('div', 'wpd-markets__tools');
  const search = el('input', 'wapp__input wpd-markets__search');
  search.type = 'search';
  search.placeholder = 'Search markets';
  search.setAttribute('aria-label', 'Search markets');
  search.addEventListener('input', () => {
    query = search.value.trim().toUpperCase();
    draw();
  });
  const favBtn = el('button', 'wpp__chip', '★ Favourites');
  favBtn.type = 'button';
  favBtn.setAttribute('aria-pressed', 'false');
  favBtn.addEventListener('click', () => {
    onlyFavs = !onlyFavs;
    favBtn.setAttribute('aria-pressed', String(onlyFavs));
    draw();
  });
  tools.append(search, favBtn);

  const table = el('table', 'wpd-table');
  const thead = el('thead');
  const headRow = el('tr');
  const tbody = el('tbody');
  const paintHeads = (): void => {
    headRow.replaceChildren(
      ...COLS.map((c) => {
        const th = el('th', c.align === 'end' ? 'is-end' : '');
        const b = el('button', 'wpd-table__sort', c.label);
        b.type = 'button';
        if (c.key === key) {
          b.classList.add('is-on');
          th.setAttribute('aria-sort', desc ? 'descending' : 'ascending');
          b.append(el('span', 'wpd-table__arrow', desc ? '▼' : '▲'));
        }
        b.addEventListener('click', () => {
          if (key === c.key) desc = !desc;
          else {
            key = c.key;
            desc = c.key !== 'coin';
          }
          paintHeads();
          draw();
        });
        th.append(b);
        return th;
      }),
      el('th', 'is-end', 'Trade'),
    );
  };
  paintHeads();
  thead.append(headRow);
  table.append(thead, tbody);
  wrap.append(tools, table);

  function draw(): void {
    const rows = o.rows();
    tbody.replaceChildren();
    if (!rows) {
      const tr = el('tr');
      const td = el('td', 'wpd-table__empty', 'Loading markets…');
      td.colSpan = COLS.length + 1;
      tr.append(td);
      tbody.append(tr);
      return;
    }
    const shown = deskSort(rows, key, desc).filter((m) => (!query || m.coin.toUpperCase().includes(query)) && (!onlyFavs || favs.has(m.coin)));
    if (shown.length === 0) {
      const tr = el('tr');
      const td = el('td', 'wpd-table__empty', onlyFavs ? 'No favourites yet: tap the star beside a market.' : 'No market matches.');
      td.colSpan = COLS.length + 1;
      tr.append(td);
      tbody.append(tr);
      return;
    }
    for (const m of shown) {
      const tr = el('tr', 'wpd-table__row');
      const pair = el('td', 'wpd-table__pair');
      const star = el('button', `wpd-table__star${favs.has(m.coin) ? ' is-on' : ''}`, '★');
      star.type = 'button';
      star.setAttribute('aria-label', favs.has(m.coin) ? `Remove ${m.coin} from favourites` : `Add ${m.coin} to favourites`);
      star.addEventListener('click', (e) => {
        e.stopPropagation();
        const on = favs.toggle(m.coin);
        star.classList.toggle('is-on', on);
        if (onlyFavs) draw();
      });
      const names = el('span', 'wpd-table__names');
      names.append(el('strong', '', `${m.coin}USD`), el('small', '', 'Perpetual'));
      const inner = el('div', 'wpd-table__pairin');
      inner.append(star, coinPic(m.coin, 28), names);
      pair.append(inner);
      const price = el('td', 'is-end wpd-table__num', formatPrice(m.midPx ?? m.markPx));
      o.priceCell(m.coin, price);
      const chg = el('td', `is-end wpd-table__num${m.change24h === null ? '' : m.change24h >= 0 ? ' is-up' : ' is-down'}`, pct(m.change24h));
      const f = fundingView(m.fundingHourly);
      const fund = el('td', `is-end wpd-table__num${f ? (f.hourlyPct >= 0 ? ' is-up' : ' is-down') : ''}`, f ? `${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : '–');
      const go = el('td', 'is-end wpd-table__go');
      const details = el('a', 'wpd-table__details', 'Details');
      details.href = `#/perps/${encodeURIComponent(m.coin)}`;
      details.addEventListener('click', (e) => e.stopPropagation());
      const trade = el('button', 'wpd-table__trade', 'Trade');
      trade.type = 'button';
      trade.addEventListener('click', (e) => {
        e.stopPropagation();
        o.open(m.coin);
      });
      go.append(details, trade);
      tr.append(
        pair,
        price,
        chg,
        el('td', 'is-end wpd-table__num', compactUsd(m.volume24hUsd)),
        el('td', 'is-end wpd-table__num', compactUsd(m.openInterestUsd)),
        fund,
        el('td', 'is-end wpd-table__num', `${m.maxLeverage}x`),
        go,
      );
      tr.addEventListener('click', () => o.open(m.coin));
      tbody.append(tr);
    }
  }
  draw();
  return Object.assign(wrap, { redraw: draw });
}
