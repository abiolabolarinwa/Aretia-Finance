/**
 * Search as a page of its own in the app (owner, 2026-12-12): the search box (with a QR scanner) at the top, then "Rising now" (tokens
 * with real value that are up over the day, from Aretia's own market index) and "Top tokens" (the best-known coins, walletPopular.ts).
 * The page borrows the one search box the wallet has ([data-wapp-search], walletSearch.ts) while it is open and puts it back where it
 * was when the page is left.
 */
import { compactUsd, formatPrice, type MarketRow } from '../swings/market/types.js';
import { isDeadMarket } from '../swings/market/dead.js';
import type { SearchHit } from '../swings/tokens/globalSearch.js';
import { OPEN_TOKEN_EVENT } from './walletSearch';
import { popularList } from './walletPopular';
import { canScan, parseScanned, scanQr } from './walletQrScan';

let home: { parent: Node; next: Node | null } | null = null;

/** "Rising now": liquid, worth at least $1M and up at least 1% today. */
export const RISING_MIN_LIQUIDITY = 100_000;
export const RISING_MIN_CAP = 1_000_000;
const RISING_SHOWN = 8;
const NETWORK: Readonly<Record<string, string>> = { solana: 'Solana', ethereum: 'Ethereum', bnb: 'BNB Chain', polygon: 'Polygon', base: 'Base', robinhood: 'Robinhood' };

/** The rising tokens worth showing, best first. Pure. */
export function risingWithValue(rows: readonly MarketRow[], n = RISING_SHOWN): MarketRow[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => (r.change.h24 ?? 0) >= 1 && (r.capUsd ?? 0) >= RISING_MIN_CAP && (r.liquidityUsd ?? 0) >= RISING_MIN_LIQUIDITY && !isDeadMarket(r))
    .filter((r) => {
      const k = `${r.chain}:${r.address.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, n);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function risingRow(r: MarketRow): HTMLElement {
  const b = el('button', 'wsp-rise');
  b.type = 'button';
  const pic = el('span', 'wsp-rise__pic');
  if (r.icon) {
    const img = el('img');
    img.src = r.icon;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(document.createTextNode(r.symbol.slice(0, 1))));
    pic.append(img);
  } else pic.textContent = r.symbol.slice(0, 1);
  const text = el('span', 'wsp-rise__text');
  text.append(el('strong', '', r.symbol), el('small', '', `${NETWORK[r.chain] ?? r.chain} · ${compactUsd(r.capUsd)} value`));
  const nums = el('span', 'wsp-rise__nums');
  nums.append(el('strong', '', r.priceUsd === null ? '–' : formatPrice(r.priceUsd)), el('small', 'is-up', `+${(r.change.h24 ?? 0).toFixed(2)}%`));
  b.append(pic, text, nums);
  b.addEventListener('click', () =>
    window.dispatchEvent(
      new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon, decimals: r.decimals, liquidityUsd: r.liquidityUsd, priceUsd: r.priceUsd, fresh: false, risk: null } satisfies SearchHit }),
    ),
  );
  return b;
}

/**
 * The last Rising list, kept on this device, so Search shows it at once (also on the first visit after the app opens) while fresh numbers
 * load (owner 2026-12-24: tab switching smooth, Search fast). Read again at most every 30 seconds; a list older than a day is not shown.
 */
const RISING_KEY = 'aretia-rising-v1';
let lastRising: MarketRow[] | null = null;
let risingAt = 0;
try {
  const kept = JSON.parse(localStorage.getItem(RISING_KEY) ?? 'null') as { at: number; rows: MarketRow[] } | null;
  if (kept && Array.isArray(kept.rows) && Date.now() - kept.at < 86_400_000) {
    lastRising = kept.rows;
    risingAt = kept.at;
  }
} catch {
  // nothing kept
}
let risingRead: Promise<MarketRow[] | null> | null = null;

/** Reads Rising (once at a time) and keeps it. Also called while the phone is idle, before Search is opened. */
export function readRising(): Promise<MarketRow[] | null> {
  if (lastRising && Date.now() - risingAt < 30_000) return Promise.resolve(lastRising);
  risingRead ??= (async () => {
    try {
      const q = new URLSearchParams({ src: 'index', kind: 'gainers', window: 'h24', page: '1', size: '50', minLiq: String(RISING_MIN_LIQUIDITY) });
      const res = await fetch(`/api/swings-market?${q}`, { headers: { accept: 'application/json' } });
      const body = (await res.json()) as { rows?: MarketRow[] };
      const rows = risingWithValue(Array.isArray(body.rows) ? body.rows : []);
      lastRising = rows;
      risingAt = Date.now();
      try {
        localStorage.setItem(RISING_KEY, JSON.stringify({ at: risingAt, rows }));
      } catch {
        // storage full
      }
      return rows;
    } catch {
      return null;
    } finally {
      risingRead = null;
    }
  })();
  return risingRead;
}

async function fillRising(host: HTMLElement): Promise<void> {
  const paint = (rows: MarketRow[]): void => host.replaceChildren(...(rows.length ? rows.map(risingRow) : [el('p', 'wsp__note', 'Nothing with real value is rising right now.')]));
  const shown = lastRising;
  if (shown) paint(shown);
  else host.replaceChildren(el('p', 'wsp__note', 'Loading…'));
  const rows = await readRising();
  if (!host.isConnected) return;
  if (rows && rows !== shown) paint(rows);
  else if (!rows && !shown) host.replaceChildren(el('p', 'wsp__note', 'Could not load rising tokens. Pull down to try again.'));
}

/** A QR button in the search box: a scanned address (or Solana Pay code) is searched for. */
function scanButton(search: HTMLElement): HTMLButtonElement | null {
  if (!canScan()) return null;
  const b = el('button', 'wsp__scan');
  b.type = 'button';
  b.setAttribute('aria-label', 'Scan a QR code');
  b.title = 'Scan a token address';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/></svg>';
  b.addEventListener('click', async () => {
    const r = await scanQr();
    if (!r.ok) return;
    const input = search.querySelector<HTMLInputElement>('input');
    if (!input) return;
    input.value = parseScanned(r.text)?.address ?? r.text.trim();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  return b;
}

export function showSearchPage(root: HTMLElement): void {
  const search = document.querySelector<HTMLElement>('[data-wapp-search]');
  root.replaceChildren();
  const slot = el('div', 'wsp__box');
  const rising = el('div', 'wsp__list');
  const top = popularList();
  top.classList.add('wsp__top');
  root.append(el('h1', 'wsp__title', 'Search'), slot, el('h2', 'wsp__h', 'Rising now'), el('p', 'wsp__sub', 'Up today, with at least $1M value and real liquidity'), rising, el('h2', 'wsp__h', 'Top tokens'), top);
  void fillRising(rising);
  if (search) {
    if (!root.contains(search.parentElement)) home = { parent: search.parentElement!, next: search.nextSibling };
    slot.append(search);
    const scan = scanButton(search);
    if (scan) slot.append(scan);
    slot.classList.toggle('has-scan', !!scan);
    document.documentElement.classList.add('on-search-page');
  }
}

/** Leaving the page: the search box goes back to its usual place. */
export function hideSearchPage(): void {
  document.documentElement.classList.remove('on-search-page');
  const search = document.querySelector<HTMLElement>('.wsp__box [data-wapp-search]');
  if (search && home?.parent.isConnected) home.parent.insertBefore(search, home.next && home.next.parentNode === home.parent ? home.next : null);
  home = null;
}
