/**
 * Phone Home, the feed under the balance (2026-12-13): "Trending now" as a swipeable rail of live cards (the pump.fun / Fomo pattern:
 * something new every visit), then "Top movers today" as a short ranked list. Both read our own index (no third party).
 *
 * Design rules taken from the research on trading apps (FCA 2022 "Gaming trading", Zoican et al. in Management Science, OSC 2024):
 * novelty and quick access keep people coming back, but celebration effects (confetti, streaks, rewards for trading more) push people
 * into riskier trades. So: no confetti, no streaks, no "you're on fire"; real numbers, the time window always said, and a plain risk line.
 */
import { CHAINS } from '../swings/core/types.js';
import { fetchIndexPage } from '../swings/market/pagedList.js';
import type { MarketRow } from '../swings/market/types.js';
import { SHOW_MARKET_EVENT } from './walletNotifications';
import { changeText, priceText } from './walletSearchDiscover';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

function pic(icon: string | null, symbol: string, size: number): HTMLElement {
  const box = el('span', 'whf__pic');
  box.style.width = box.style.height = `${size}px`;
  if (icon) {
    const img = el('img');
    img.src = icon;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => img.replaceWith(document.createTextNode(symbol.slice(0, 2).toUpperCase())));
    box.append(img);
  } else box.textContent = symbol.slice(0, 2).toUpperCase();
  return box;
}

function open(r: MarketRow): void {
  window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon, page: 'swings' } }));
}

function railCard(r: MarketRow, rank: number): HTMLElement {
  const up = (r.change.h24 ?? 0) >= 0;
  const b = el('button', `whf__card ${up ? 'is-up' : 'is-down'}`);
  b.type = 'button';
  b.style.setProperty('--i', String(rank));
  const top = el('span', 'whf__card-top');
  top.append(pic(r.icon, r.symbol, 36), el('span', 'whf__rank', `#${rank + 1}`));
  b.append(
    top,
    el('strong', 'whf__sym', r.symbol),
    el('small', 'whf__chain', CHAINS[r.chain]?.name ?? r.chain),
    el('span', 'whf__price', priceText(r.priceUsd)),
    el('span', 'whf__chg', changeText(r.change.h24)),
  );
  b.setAttribute('aria-label', `${r.symbol}, ${priceText(r.priceUsd)}, ${changeText(r.change.h24)} in 24 hours`);
  b.addEventListener('click', () => open(r));
  return b;
}

function moverRow(r: MarketRow): HTMLElement {
  const up = (r.change.h24 ?? 0) >= 0;
  const b = el('button', 'whf__row');
  b.type = 'button';
  const text = el('span', 'whf__row-t');
  text.append(el('strong', '', r.symbol), el('small', '', r.name && r.name !== r.symbol ? r.name : (CHAINS[r.chain]?.name ?? r.chain)));
  const side = el('span', 'whf__row-s');
  side.append(el('span', 'whf__price', priceText(r.priceUsd)), el('span', `whf__pill ${up ? 'is-up' : 'is-down'}`, changeText(r.change.h24)));
  b.append(pic(r.icon, r.symbol, 40), text, side);
  b.addEventListener('click', () => open(r));
  return b;
}

function section(title: string, sub: string, href: string): { box: HTMLElement; body: HTMLElement } {
  const box = el('section', 'whf');
  const head = el('div', 'whf__head');
  const h = el('h2', 'whf__h');
  h.append(document.createTextNode(title));
  const live = el('span', 'whf__live');
  live.setAttribute('aria-hidden', 'true');
  h.prepend(live);
  const more = el('a', 'whf__more', 'See all');
  more.href = href;
  head.append(h, more);
  const body = el('div', 'whf__body');
  box.append(head, el('p', 'whf__sub', sub), body);
  return { box, body };
}

const skel = (cls: string, n: number): HTMLElement[] => Array.from({ length: n }, () => el('div', `${cls} whf__skel`));

/** Puts the feed on phone Home right under the balance and its actions. Reads the lists once, then again when Home is shown after 60 s. */
export function initHomeFeed(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const hero = document.querySelector('.wapp-dash__hero');
  if (hero) mountFeed(hero, '');
  // Signed out (or looking around): Home was one big sign-in card, a dead end. The sign-in is now compact and the live feed follows it.
  const gate = document.querySelector('[data-gate]');
  if (gate) mountFeed(gate, 'whf--gate');
}

function mountFeed(anchor: Element, extra: string): void {
  const trending = section('Trending now', 'Most traded in the last 24 hours', '#/swings');
  const rail = el('div', 'whf__rail');
  rail.setAttribute('role', 'list');
  trending.body.append(rail);
  const movers = section('Top movers today', 'Biggest 24-hour price changes, $10k+ liquidity', '#/swings');
  const list = el('div', 'whf__list');
  movers.body.append(list);
  movers.box.append(el('p', 'whf__risk', 'Prices can move fast in both directions. Only trade what you can afford to lose.'));
  if (extra) {
    trending.box.classList.add(extra);
    movers.box.classList.add(extra);
  }
  anchor.after(trending.box, movers.box);

  let at = 0;
  const load = (): void => {
    if (Date.now() - at < 60_000) return;
    at = Date.now();
    if (!rail.childElementCount) rail.append(...skel('whf__card', 4));
    if (!list.childElementCount) list.append(...skel('whf__row', 4));
    void fetchIndexPage({ kind: 'trending', chain: '', window: 'h24', page: 1, size: 50, minLiquidityUsd: 10_000 })
      .then((p) => {
        if (!p || p.rows.length === 0) return void (trending.box.hidden = true);
        rail.replaceChildren(...p.rows.slice(0, 10).map((r, i) => railCard(r, i)));
      })
      .catch(() => (trending.box.hidden = true));
    void fetchIndexPage({ kind: 'gainers', chain: '', window: 'h24', page: 1, size: 50, minLiquidityUsd: 10_000 })
      .then((p) => {
        if (!p || p.rows.length === 0) return void (movers.box.hidden = true);
        list.replaceChildren(...p.rows.slice(0, 5).map(moverRow));
      })
      .catch(() => (movers.box.hidden = true));
  };
  load();
  window.addEventListener('hashchange', () => {
    if (location.hash === '' || location.hash === '#/' || location.hash === '#/dashboard') load();
  });
}
