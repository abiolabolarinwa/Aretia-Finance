/**
 * What the search shows before anything is typed (computers): the most traded tokens right now from Aretia's own index, and the
 * busiest perps on Hyperliquid, as a grid of cards. Picking a token opens it like a search result; picking a perp opens Perps.
 */
import { CHAINS } from '../swings/core/types.js';
import type { SearchHit } from '../swings/tokens/globalSearch.js';
import { fetchIndexPage } from '../swings/market/pagedList.js';
import type { MarketRow } from '../swings/market/types.js';
import { createHlClient, type PerpMarket } from '../swings/perps/hyperliquid.js';

type Tab = 'tokens' | 'perps';
const KEEP_MS = 60_000;
let tokensAt = 0;
let tokens: MarketRow[] = [];
let perpsAt = 0;
let perps: PerpMarket[] = [];
let tab: Tab = 'tokens';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** A price as people read it: more digits for small prices. Pure. */
export function priceText(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return '';
  if (p >= 1000) return `$${Math.round(p).toLocaleString('en-US')}`;
  if (p >= 1) return `$${p.toFixed(2)}`;
  if (p >= 0.01) return `$${p.toFixed(4)}`;
  return `$${p.toPrecision(3)}`;
}

/** "+12.3%" or "-4.0%", or empty. Pure. */
export function changeText(c: number | null): string {
  if (c === null || !Number.isFinite(c)) return '';
  // Past 1,000% the sign is said by the words alone: ">1,000%" up, "<-1,000%" down (no "+>").
  if (Math.abs(c) >= 1000) return c > 0 ? '>1,000%' : '<-1,000%';
  return `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`;
}

/** The busiest perps first, leaving out ones that barely trade. Pure. */
export function topPerps(list: readonly PerpMarket[], n = 12): PerpMarket[] {
  return [...list].filter((m) => (m.volume24hUsd ?? 0) > 0).sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).slice(0, n);
}

function avatar(icon: string | null, label: string): HTMLElement {
  const letters = el('span', 'wsd__logo wsd__logo--letters', label.slice(0, 2).toUpperCase());
  if (!icon) return letters;
  const img = el('img', 'wsd__logo');
  img.src = icon;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => img.replaceWith(letters));
  return img;
}

function card(o: { icon: string | null; title: string; sub: string; price: string; change: string; up: boolean; onPick: () => void }): HTMLElement {
  const b = el('button', 'wsd__card');
  b.type = 'button';
  const text = el('span', 'wsd__text');
  text.append(el('strong', '', o.title), el('small', '', o.sub));
  const side = el('span', 'wsd__side');
  side.append(el('span', 'wsd__price', o.price), el('span', `wsd__change ${o.up ? 'is-up' : 'is-down'}`, o.change));
  b.append(avatar(o.icon, o.title), text, side);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', o.onPick);
  return b;
}

/** Placeholder cards in the shape of the real ones (picture, name, price), shimmering while the list loads. */
export function skeletonCards(n: number, label: string): HTMLElement[] {
  return Array.from({ length: n }, (_, i) => {
    const c = el('div', 'wsd__card wsd__card--skel');
    c.setAttribute('aria-hidden', 'true');
    if (i === 0) {
      c.removeAttribute('aria-hidden');
      c.setAttribute('role', 'status');
      c.setAttribute('aria-label', label);
    }
    const text = el('span', 'wsd__text');
    text.append(el('i', 'wsd__bone wsd__bone--title'), el('i', 'wsd__bone wsd__bone--sub'));
    const side = el('span', 'wsd__side');
    side.append(el('i', 'wsd__bone wsd__bone--price'), el('i', 'wsd__bone wsd__bone--chg'));
    c.append(el('i', 'wsd__bone wsd__bone--pic'), text, side);
    return c;
  });
}

/** The block under "Recently viewed". `choose` opens a token the way a search result does; `done` closes the search. */
export function discoverBlock(choose: (h: SearchHit) => void, done: () => void): HTMLElement {
  const box = el('li', 'wsd');
  box.setAttribute('role', 'presentation');
  const tabs = el('div', 'wsd__tabs');
  tabs.setAttribute('role', 'tablist');
  const grid = el('div', 'wsd__grid');
  const make = (t: Tab, label: string): HTMLButtonElement => {
    const b = el('button', 'wsd__tab', label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      tab = t;
      paint();
    });
    return b;
  };
  const tTokens = make('tokens', 'Trending tokens');
  const tPerps = make('perps', 'Perps');
  tabs.append(tTokens, tPerps);
  box.append(tabs, grid);

  function paint(): void {
    tTokens.setAttribute('aria-selected', String(tab === 'tokens'));
    tPerps.setAttribute('aria-selected', String(tab === 'perps'));
    grid.replaceChildren();
    if (tab === 'tokens') {
      if (tokens.length === 0) grid.append(...skeletonCards(8, 'Loading what is trending'));
      for (const r of tokens)
        grid.append(
          card({
            icon: r.icon,
            title: r.symbol,
            sub: `${r.name || r.symbol} · ${CHAINS[r.chain]?.name ?? r.chain}`,
            price: priceText(r.priceUsd),
            change: changeText(r.change.h24),
            up: (r.change.h24 ?? 0) >= 0,
            onPick: () => choose({ chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon, decimals: null, liquidityUsd: r.liquidityUsd ?? null, priceUsd: r.priceUsd, fresh: false, risk: null } as SearchHit),
          }),
        );
    } else {
      if (perps.length === 0) grid.append(...skeletonCards(8, 'Loading perps'));
      for (const m of perps)
        grid.append(
          card({
            icon: null,
            title: `${m.coin}-USD`,
            sub: `Perp · up to ${m.maxLeverage}x`,
            price: priceText(m.markPx),
            change: changeText(m.change24h),
            up: (m.change24h ?? 0) >= 0,
            onPick: () => {
              done();
              location.hash = `#/perps/${encodeURIComponent(m.coin)}`;
            },
          }),
        );
    }
  }
  paint();

  if (Date.now() - tokensAt > KEEP_MS)
    void fetchIndexPage({ kind: 'trending', chain: '', window: 'h24', page: 1, size: 50, minLiquidityUsd: 10_000 })
      .then((p) => {
        if (!p) return;
        tokensAt = Date.now();
        tokens = p.rows.slice(0, 12);
        if (box.isConnected) paint();
      })
      .catch(() => undefined);
  if (Date.now() - perpsAt > KEEP_MS)
    void createHlClient()
      .markets()
      .then((list) => {
        perpsAt = Date.now();
        perps = topPerps(list);
        if (box.isConnected) paint();
      })
      .catch(() => undefined);
  return box;
}
