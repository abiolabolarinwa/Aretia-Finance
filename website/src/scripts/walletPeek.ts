/**
 * Press and hold a token in a list: a quick look rises from the row, the way iOS previews a link. A card with the token's picture,
 * name, network, price, how it moved (5 minutes, 1 hour, 6 hours, 24 hours) and its key numbers, and under it a short menu (open the
 * chart, buy, favourite, copy the address). The list stays on screen behind, blurred and dimmed. A tap outside, Escape or the
 * phone's Back closes it. Drawn with DOM calls only.
 */
import { CHAINS } from '../swings/core/types.js';
import { compactUsd, formatAge, formatChange, formatPrice, type MarketRow } from '../swings/market/types.js';
import { marketLogo } from './walletMarketTable.js';

/** How long a finger rests on a row before the quick look opens. */
export const PEEK_MS = 420;
/** Movement that cancels a press (it is a scroll or a swipe). */
export const PEEK_SLOP = 8;

export interface PeekActions {
  open(row: MarketRow): void;
  trade?(row: MarketRow): void;
  favourites?: { has(row: MarketRow): boolean; toggle(row: MarketRow): void };
}

/** The numbers the card shows, as label and value, leaving out the ones not known. Pure. */
export function peekStats(r: MarketRow, now = Date.now()): [string, string][] {
  void now;
  const out: [string, string][] = [];
  if (r.capUsd !== null) out.push([r.capIsFdv ? 'FDV' : 'Market cap', compactUsd(r.capUsd)]);
  if (r.liquidityUsd !== null) out.push(['Liquidity', compactUsd(r.liquidityUsd)]);
  if (r.volume24hUsd !== null) out.push(['Volume 24h', compactUsd(r.volume24hUsd)]);
  if (r.txns24h !== null) out.push(['Trades 24h', r.txns24h.toLocaleString('en-US')]);
  if (r.traders24h !== null) out.push(['Traders 24h', r.traders24h.toLocaleString('en-US')]);
  if (r.ageMs !== null) out.push(['Age', formatAge(r.ageMs)]);
  return out.slice(0, 6);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function icon(d: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', '20');
  s.setAttribute('height', '20');
  s.setAttribute('aria-hidden', 'true');
  for (const part of d.split('|')) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', part);
    s.append(p);
  }
  return s;
}

const ICONS = {
  chart: 'M4 19h16|M6 16l4-5 3 3 5-7',
  buy: 'M12 5v14|M5 12h14',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z|M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
};

let current: { close(): void } | null = null;

export function closePeek(): void {
  current?.close();
}

export interface QuickLookItem {
  text: string;
  /** An icon path, from the ICONS of this file or another 24x24 outline. */
  glyph: string;
  run(): void;
  cls?: string;
}

/** Icons other lists use in their quick looks. */
export const PEEK_ICONS = ICONS;

/** Opens the quick look for `row`, rising from the row on screen (`from`). */
export function openPeek(row: MarketRow, from: HTMLElement, a: PeekActions): void {
  const card = el('div', 'wapp-peek__card');
  const head = el('div', 'wapp-peek__head');
  const pic = marketLogo(row);
  pic.classList.add('wapp-peek__logo');
  const who = el('div', 'wapp-peek__who');
  who.append(el('strong', '', row.name || row.symbol), el('span', '', `${row.symbol} · ${CHAINS[row.chain]?.name ?? row.chain}`));
  head.append(pic, who);
  const priceRow = el('div', 'wapp-peek__price');
  priceRow.append(el('strong', '', formatPrice(row.priceUsd)));
  const day = row.change.h24;
  if (day !== null) priceRow.append(el('span', `wapp-peek__chg ${day >= 0 ? 'is-up' : 'is-down'}`, formatChange(day)));
  const moves = el('div', 'wapp-peek__moves');
  for (const [k, v] of [['5m', row.change.m5], ['1h', row.change.h1], ['6h', row.change.h6], ['24h', row.change.h24]] as const) {
    const m = el('div', `wapp-peek__move${v === null ? '' : v >= 0 ? ' is-up' : ' is-down'}`);
    m.append(el('small', '', k), el('span', '', v === null ? '–' : formatChange(v)));
    moves.append(m);
  }
  const stats = el('dl', 'wapp-peek__stats');
  for (const [k, v] of peekStats(row)) {
    const d = el('div');
    d.append(el('dt', '', k), el('dd', '', v));
    stats.append(d);
  }
  card.append(head, priceRow, moves, stats);

  const items: QuickLookItem[] = [{ text: 'Open chart', glyph: ICONS.chart, run: () => a.open(row) }];
  if (a.trade) items.push({ text: `Buy ${row.symbol}`, glyph: ICONS.buy, run: () => a.trade!(row) });
  if (a.favourites) {
    const fav = a.favourites;
    items.push({ text: fav.has(row) ? 'Remove from favourites' : 'Add to favourites', glyph: ICONS.star, run: () => fav.toggle(row), cls: fav.has(row) ? 'is-fav' : '' });
  }
  items.push({ text: 'Copy address', glyph: ICONS.copy, run: () => void navigator.clipboard?.writeText(row.address).catch(() => undefined) });
  openQuickLook({ label: `${row.symbol} at a glance`, card, items }, from);
}

/**
 * The quick look itself, for any list: `card` (built with the wapp-peek__ classes) over a short menu, rising from `from`, the list behind
 * blurred. A tap outside, Escape, a menu choice or a change of page closes it.
 */
export function openQuickLook(o: { label: string; card: HTMLElement; items: readonly QuickLookItem[] }, from: HTMLElement): void {
  closePeek();
  const layer = el('div', 'wapp-peek');
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', o.label);
  const menu = el('div', 'wapp-peek__menu');
  menu.setAttribute('role', 'menu');
  for (const it of o.items) {
    const b = el('button', `wapp-peek__item ${it.cls ?? ''}`.trim());
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.append(el('span', '', it.text), icon(it.glyph));
    b.addEventListener('click', () => {
      close();
      it.run();
    });
    menu.append(b);
  }

  const stack = el('div', 'wapp-peek__stack');
  stack.append(o.card, menu);
  layer.append(stack);
  // The card grows out of the row that was pressed.
  const r = from.getBoundingClientRect();
  stack.style.setProperty('--from-y', `${Math.round(r.top + r.height / 2 - window.innerHeight / 2)}px`);
  document.body.append(layer);
  // The finger that opened it is still down: the phone would start selecting the text under it. Nothing is selected here.
  const unselect = (): void => window.getSelection?.()?.removeAllRanges();
  unselect();
  document.addEventListener('selectionchange', unselect);
  requestAnimationFrame(() => layer.classList.add('is-open'));

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  function close(): void {
    if (current?.close !== close) return;
    current = null;
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('selectionchange', unselect);
    layer.classList.remove('is-open');
    layer.classList.add('is-closing');
    window.setTimeout(() => layer.remove(), 220);
  }
  layer.addEventListener('click', (e) => {
    if (e.target === layer || e.target === stack) close();
  });
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close, { once: true });
  current = { close };
  try {
    navigator.vibrate?.(12);
  } catch {
    // no vibration here
  }
}

/** Press and hold on `target` opens the quick look; a move, a lift or a scroll before then cancels it, and the tap after it is swallowed. */
export function addLongPress(target: HTMLElement, row: MarketRow, a: PeekActions): void {
  addHold(target, () => openPeek(row, target, a));
}

/** Press and hold on `target` runs `open`; a move, a lift or a scroll before then cancels it, and the tap after it is swallowed. */
export function addHold(target: HTMLElement, open: () => void): void {
  let timer = 0;
  let x = 0;
  let y = 0;
  let fired = false;
  const cancel = (): void => {
    window.clearTimeout(timer);
    timer = 0;
    target.classList.remove('is-pressing');
  };
  target.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fired = false;
    x = e.clientX;
    y = e.clientY;
    cancel();
    target.classList.add('is-pressing');
    timer = window.setTimeout(() => {
      timer = 0;
      fired = true;
      target.classList.remove('is-pressing');
      open();
    }, PEEK_MS);
  });
  target.addEventListener('pointermove', (e) => {
    if (timer && (Math.abs(e.clientX - x) > PEEK_SLOP || Math.abs(e.clientY - y) > PEEK_SLOP)) cancel();
  });
  target.addEventListener('pointerup', cancel);
  target.addEventListener('pointercancel', cancel);
  target.addEventListener('pointerleave', cancel);
  // The phone's own long-press menu (copy, open in a new tab) is replaced by the quick look.
  target.addEventListener('contextmenu', (e) => e.preventDefault());
  target.addEventListener(
    'click',
    (e) => {
      if (!fired) return;
      fired = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
}
