/**
 * The token page opened from a row in Find Tokens or Marketplace: Aretia's TradingView chart (light theme, with
 * its own timeframe and drawing toolbars) filling the width, and beside it the numbers that matter: price, liquidity,
 * value, the 5M to 24H changes, buys and sells, volume, the pool's age and the project's own links. No advertising.
 */
import { appHash, viewTitle, marketsHash, openTokenFrom, tokenOrigin } from './walletRoute';
import { keptLaunches, readLaunches } from './launchRows';
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { AretiaPoolFinder, type PoolFinder } from '../swings/charts/dexscreener.js';
import { KeptPoolFinder } from '../swings/charts/keptPool.js';
import { watchChainPrice } from '../swings/charts/chainWatch.js';
import { fetchPairDetail, WINDOWS, type PairDetail, type Win } from '../swings/charts/pairDetail.js';
import { poolDetailsGroup } from './walletMarketPanel.js';
import { embedUrl, GECKO_NETWORK } from '../swings/charts/pool.js';
import { loadChartingLibrary, mountTvChart, type TvChart } from './walletTvChart';
import { createPoolDatafeed } from '../swings/charts/tvDatafeed.js';
import { mountTrades, prefetchTrades, type TradesTable } from './walletTxTable';
import { compactCount, compactUsd, formatAge, formatChange, formatPrice } from '../swings/market/types.js';
import { cachedLogo, ensureLogos, fallbackLogo, nativeLogo } from '../swings/tokens/logos.js';
import { verifiedBadge } from '../lib/verifiedBadge.js';
import { onAretiaChecks } from '../lib/aretiaChecks.js';
import { tokenShare, walletTokenPath } from './tokenPageCore';
import { fetchIndexedPages, fetchIndexedRows } from '../swings/mi/clientRows.js';
import type { MarketRow } from '../swings/market/types.js';
import { rememberToken } from './walletRecentTokens';
import { shareButton } from './walletShareButton';
import { openInsight } from './walletInsights';
import { linkIconSvg, linkKind } from './tokenLinkIcons';

export interface TokenPageOptions {
  chain: ChainId;
  address: string;
  symbol: string;
  name: string;
  icon: string | null;
  /** Null when swaps on this network are switched off. */
  onSwap: (() => void) | null;
  /** Puts the live swap card, with this token chosen, into the given box (the top of the side panel); 'sell' puts the token on the paying side. */
  mountSwap?: (host: HTMLElement, side?: 'buy' | 'sell') => void;
  /** How much of this token the connected wallet holds, or null when that is not known (no wallet, another network). */
  holding?: () => { amount: number } | null;
  /** The token's place in the person's favourites. */
  favourite?: { on(): boolean; toggle(): void };
  /** Takes the swap card back out, when the page closes or another token opens. */
  unmountSwap?: () => void;
  onBack(): void;
  /** True on the Swap page itself, which has no list to go back to: the button is left out. */
  hideBack?: boolean;
  /** Opened from Launch Box: the left list shows the tokens created on Aretia instead of the network's busiest. */
  launched?: boolean;
}

const LABEL: Record<Win, string> = { m5: '5M', h1: '1H', h6: '6H', h24: '24H' };
/** The timeframe buttons under the chart on a phone: the chart's interval code and its name. */
const TIMEFRAMES: readonly [string, string][] = [['1', '1m'], ['15', '15m'], ['60', '1H'], ['240', '4H'], ['1D', '1D']];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function picture(symbol: string, url: string | null): HTMLElement {
  const letters = el('span', 'wapp-avatar wapp-tp__logo', (symbol || '?').slice(0, 2).toUpperCase());
  if (!url || !(/^https:\/\//.test(url) || url.startsWith('/'))) return letters;
  const img = el('img', 'wapp-avatar wapp-tp__logo');
  img.alt = '';
  img.width = 40;
  img.height = 40;
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.addEventListener('error', () => img.replaceWith(letters), { once: true });
  return img;
}

function stat(label: string, value: string, tone?: 'is-up' | 'is-down', key?: string): HTMLElement {
  const d = el('div', tone ? `wapp-tp__stat ${tone}` : 'wapp-tp__stat');
  if (key) d.dataset.live = key;
  d.append(el('span', 'wapp-tp__k', label), el('strong', 'wapp-tp__v', value));
  return d;
}

function nativePrice(d: PairDetail): string {
  return d.priceNative === null ? '–' : `${formatPrice(d.priceNative).replace('$', '')} ${d.quoteSymbol}`;
}

/**
 * A pool's last numbers, kept on this device (owner 2026-12-24: the token page must load faster): a token opened before shows its price,
 * market cap and the rest at once, and the fresh read replaces them a moment later. Kept for a day, for the last 150 pools.
 */
const KEPT_DETAIL_KEY = 'aretia-kept-detail-v1';
const KEPT_DETAIL_MS = 86_400_000;
type KeptDetails = Record<string, { at: number; d: PairDetail }>;
function readKeptDetails(): KeptDetails {
  try {
    return (JSON.parse(localStorage.getItem(KEPT_DETAIL_KEY) ?? '{}') as KeptDetails) ?? {};
  } catch {
    return {};
  }
}
function keepDetail(key: string, d: PairDetail): void {
  try {
    const all = readKeptDetails();
    all[key] = { at: Date.now(), d };
    for (const k of Object.keys(all).sort((a, b) => all[b]!.at - all[a]!.at).slice(150)) delete all[k];
    localStorage.setItem(KEPT_DETAIL_KEY, JSON.stringify(all));
  } catch {
    // storage full or blocked
  }
}
export function keptDetail(chain: ChainId, pool: string, now = Date.now()): PairDetail | null {
  const hit = readKeptDetails()[`${chain}:${pool}`];
  return hit && now - hit.at < KEPT_DETAIL_MS && hit.d ? hit.d : null;
}

/** A pool's numbers read in the last few seconds, shared by the prefetch and the page, so a token tapped right after it was touched is not read twice. */
const detailReads = new Map<string, { at: number; p: Promise<PairDetail> }>();
const DETAIL_FRESH_MS = 15_000;
function pairDetail(chain: ChainId, pool: string): Promise<PairDetail> {
  const key = `${chain}:${pool}`;
  const hit = detailReads.get(key);
  if (hit && Date.now() - hit.at < DETAIL_FRESH_MS) return hit.p;
  const p = fetchPairDetail(chain, pool);
  void p.then((d) => keepDetail(key, d), () => undefined);
  detailReads.set(key, { at: Date.now(), p });
  p.catch(() => detailReads.delete(key));
  if (detailReads.size > 60) detailReads.delete(detailReads.keys().next().value!);
  return p;
}

export function createTokenPage(finder: PoolFinder = new KeptPoolFinder(new AretiaPoolFinder())) {
  /** The pool the chart on the page is drawing, so filling in the numbers does not draw it a second time. */
  let chartPool = '';
  const root = el('section', 'wapp-tp');
  let seq = 0;
  let active: AbortController | null = null;
  let tv: TvChart | null = null;
  let trades: TradesTable | null = null;
  let swapHost: HTMLElement | null = null;
  let tabsEl: HTMLElement | null = null;
  let detailEl: HTMLElement | null = null;
  let unmountSwap: (() => void) | undefined;

  /** The swap card sits above the numbers, like a trading screen: chart on the left, trade on the right. */
  function mountSwapInto(o: TokenPageOptions, side: HTMLElement): void {
    unmountSwap?.();
    unmountSwap = o.unmountSwap;
    swapHost = null;
    if (!o.mountSwap || !o.onSwap) return;
    swapHost = el('div', 'wapp-tp__swap');
    side.prepend(swapHost);
    o.mountSwap(swapHost);
  }

  function skeleton(o: TokenPageOptions): { chart: HTMLElement; side: HTMLElement; title: HTMLElement } {
    tv?.dispose();
    tv = null;
    trades?.dispose();
    trades = null;
    root.replaceChildren();
    const bar = el('div', 'wapp-tp__top');
    const back = el('button', 'wapp__btn wapp__btn--ghost wapp-tp__back');
    back.type = 'button';
    back.setAttribute('aria-label', 'Back to the list');
    back.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="wapp-tp__backicon"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="wapp-tp__backtext">Back to the list</span>';
    back.addEventListener('click', () => o.onBack());
    const title = el('div', 'wapp-tp__title');
    const headline = el('div', 'wapp-tp__headline');
    headline.dataset.tpHeadline = '';
    // The numbers that matter (prices, liquidity, value, trades) sit in this row, beside the name and price.
    const stats = el('div', 'wapp-tp__stats');
    stats.dataset.tpStats = '';
    const actions = el('div', 'wapp-tp__acts');
    if (o.favourite) {
      const fav = o.favourite;
      const star = el('button', 'wapp__btn wapp__btn--ghost wapp-tp__fav');
      star.type = 'button';
      const paint = (): void => {
        const on = fav.on();
        star.textContent = on ? '★' : '☆';
        star.setAttribute('aria-pressed', String(on));
        star.setAttribute('aria-label', on ? `Remove ${o.symbol} from watchlist` : `Add ${o.symbol} to watchlist`);
      };
      star.addEventListener('click', () => {
        fav.toggle();
        paint();
      });
      paint();
      actions.append(star);
    }
    actions.append(shareButton(tokenShare(o.chain, o.address, o.symbol)));
    // The amount of this token the wallet holds and what it is worth (filled once the price is known).
    const position = el('div', 'wapp-tp__position');
    position.dataset.tpPosition = '';
    position.hidden = true;
    bar.append(...(o.hideBack ? [] : [back]), title, headline, position, stats, actions);
    const grid = el('div', 'wapp-tp__grid');
    const chart = el('div', 'wapp-tp__chart');
    const side = el('aside', 'wapp-tp__side');
    side.id = 'wapp-tp-side';
    grid.append(chart, side);
    root.append(bar, grid);
    if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1600px)').matches) mountRail(grid, o.chain, o.address, o.launched === true);
    const nameEl = el('strong', 'wapp-tp__name', o.symbol);
    const placeCheck = (): void => {
      if (title.querySelector('.avb')) return;
      const check = verifiedBadge(o.chain, o.address);
      if (check) nameEl.after(check);
    };
    onAretiaChecks(placeCheck);
    title.append(picture(o.symbol, o.icon ?? cachedLogo(o.chain, o.address)), nameEl, el('span', 'wapp-tp__net', `${o.name ? `${o.name} · ` : ''}${CHAINS[o.chain].name}`));
    placeCheck();
    chart.append(el('p', 'wapp__fine', 'Finding the main pool for this token…'));
    mountSwapInto(o, side);
    side.append(el('p', 'wapp__fine', 'Loading the numbers…'));
    // Phones: a buy button fixed at the bottom of the screen that takes you to the swap card under the chart (hidden on wider screens).
    if (swapHost || o.onSwap) {
      const dock = el('div', 'wapp-tp__dock');
      // Sell and Buy open the swap card in a sheet from the bottom of the screen (it is put back under the chart when the sheet closes).
      const trade = (side: 'buy' | 'sell'): void => {
        // Signed out (looking around from a shared link): ask to sign in, instead of a trade box that cannot work.
        if (document.querySelector<HTMLElement>('[data-wapp]')?.dataset.connected !== 'true') {
          window.dispatchEvent(new CustomEvent('aretia-ask-signin'));
          return;
        }
        if (swapHost && o.mountSwap) {
          o.mountSwap(swapHost, side);
          openInsight({ label: `${side === 'buy' ? 'Buy' : 'Sell'} ${o.symbol}`, el: swapHost });
        } else o.onSwap?.();
      };
      const sell = el('button', 'wapp__btn wapp-tp__sell', 'Sell');
      sell.type = 'button';
      sell.addEventListener('click', () => trade('sell'));
      const buy = el('button', 'wapp__btn wapp__btn--primary wapp-tp__buy', 'Buy');
      buy.type = 'button';
      buy.addEventListener('click', () => trade('buy'));
      dock.append(sell, buy);
      root.append(dock);
    }
    // Phones: Chart, Trades and About as tabs under the header, one at a time (wider screens show everything; see wallet/index.astro).
    const tabs = el('div', 'wapp-tp__tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', `${o.symbol} views`);
    const tabList: [string, string][] = [['trades', 'Trades'], ['about', 'About'], ['detail', 'Detail']];
    const pick = (key: string): void => {
      root.dataset.tpTab = key;
      tabs.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === key)));
    };
    for (const [key, label] of tabList) {
      const b = el('button', 'wapp-tp__tab', label);
      b.type = 'button';
      b.dataset.tab = key;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => pick(key));
      tabs.append(b);
    }
    // Under the chart, after its timeframe buttons (fill puts them there once the chart is drawn).
    chart.after(tabs);
    tabsEl = tabs;
    // Phones: the numbers (price in the quote token, liquidity, FDV, market cap, trades) move to the Detail tab.
    if (window.matchMedia('(max-width: 720px)').matches) {
      detailEl = el('div', 'wapp-tp__detail');
      detailEl.append(stats);
    } else detailEl = null;
    pick('trades');
    return { chart, side, title };
  }

  function fill(o: TokenPageOptions, parts: { chart: HTMLElement; side: HTMLElement }, pool: string, d: PairDetail | null, problem: string | null): void {
    // Once the pool is read, the recent list gets the token's real symbol, name and picture (a page opened from a link only had the address).
    if (d) rememberToken({ chain: o.chain, address: o.address, symbol: d.baseSymbol || o.symbol, name: d.name || o.name || '', icon: d.icon ?? o.icon ?? null });
    // The chart is usually drawn already (open() starts it as soon as the pool is known); only a different pool draws it again.
    if (chartPool !== pool) drawChart(o, parts, pool, d?.quoteSymbol ?? null, d?.priceUsd ?? null);
    fillSide(o, parts, pool, d, problem);
  }

  /** Aretia's own TradingView chart and the pool's recent trades, drawn into the page. */
  function drawChart(o: TokenPageOptions, parts: { chart: HTMLElement }, pool: string, quoteSymbol: string | null, priceHint: number | null): void {
    chartPool = pool;
    tv?.dispose();
    trades?.dispose();
    const plot = el('div', 'wapp-tp__frame');
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', `${o.symbol} price chart`);
    const tradesHost = el('div', 'wapp-tp__trades');
    // Phones: timeframe buttons under the chart (the chart's own toolbars are left out there).
    const phone = window.matchMedia('(max-width: 720px)').matches;
    const frames = el('div', 'wapp-tp__tf');
    frames.setAttribute('role', 'group');
    frames.setAttribute('aria-label', 'Timeframe');
    for (const [code, label] of TIMEFRAMES) {
      const b = el('button', 'wapp-tp__tfbtn', label);
      b.type = 'button';
      b.dataset.tf = code;
      b.setAttribute('aria-pressed', String(code === '15'));
      b.addEventListener('click', () => {
        tv?.setInterval?.(code);
        frames.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      });
      frames.append(b);
    }
    parts.chart.replaceChildren(plot, frames, ...(tabsEl ? [tabsEl] : []), tradesHost, ...(detailEl ? [detailEl] : []));
    tv = mountTvChart(plot, { chain: o.chain, pool, symbol: o.symbol, target: o.address, ...(quoteSymbol ? { quoteSymbol } : {}), priceHint, interval: '15', toolbar: !phone, minimal: phone, fallbackUrl: embedUrl({ network: GECKO_NETWORK[o.chain], pool }), title: `${o.symbol} price chart` });
    // The pool's recent trades, under the chart.
    trades = mountTrades(tradesHost, { chain: o.chain, pool, symbol: o.symbol, ...(quoteSymbol ? { quoteSymbol } : {}) });
  }

  function fillSide(o: TokenPageOptions, parts: { side: HTMLElement }, pool: string, d: PairDetail | null, problem: string | null): void {
    const side = parts.side;
    side.replaceChildren(...(swapHost ? [swapHost] : []));
    const net = CHAINS[o.chain].name;
    const headline = root.querySelector<HTMLElement>('[data-tp-headline]');
    if (headline) {
      headline.replaceChildren();
      if (d) {
        const day = d.change.h24;
        const chg = el('span', `wapp-tp__chg ${day === null ? '' : day >= 0 ? 'is-up' : 'is-down'}`, formatChange(day));
        const priceEl = el('strong', 'wapp-tp__price', formatPrice(d.priceUsd));
        priceEl.dataset.live = 'price';
        chg.dataset.live = 'chg24';
        headline.append(priceEl, chg);
        // What the wallet holds of this token, and its worth at this price.
        const pos = root.querySelector<HTMLElement>('[data-tp-position]');
        const held = o.holding?.();
        if (pos && held && held.amount > 0) {
          const worth = d.priceUsd !== null ? held.amount * d.priceUsd : null;
          const worthEl = el('span', 'wapp-tp__posworth', worth === null ? '' : formatPrice(worth));
          // The worth follows every price tick (showPrice), flashing green or red as it moves.
          worthEl.dataset.live = 'posworth';
          worthEl.dataset.amount = String(held.amount);
          if (worth !== null) worthEl.dataset.was = String(worth);
          pos.replaceChildren(el('span', 'wapp-tp__poslabel', 'Your position'), el('strong', '', `${held.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${o.symbol}`), worthEl);
          pos.hidden = false;
        }
        // After a buy or sell the wallet's balances are read again (aretia:holdings): the amount, and its worth at the last price, follow.
        if (pos && !pos.dataset.watching) {
          pos.dataset.watching = '1';
          const onHoldings = (): void => {
            if (!pos.isConnected) return void window.removeEventListener('aretia:holdings', onHoldings);
            const now = o.holding?.();
            const amt = now?.amount ?? 0;
            if (amt <= 0) return void (pos.hidden = true);
            const last = Number(root.querySelector<HTMLElement>('[data-live="price"]')?.dataset.was);
            const px = Number.isFinite(last) && last > 0 ? last : null;
            if (!pos.querySelector('strong')) {
              const nw = el('span', 'wapp-tp__posworth', '');
              nw.dataset.live = 'posworth';
              pos.replaceChildren(el('span', 'wapp-tp__poslabel', 'Your position'), el('strong', '', ''), nw);
            }
            const strong = pos.querySelector('strong')!;
            const w = pos.querySelector<HTMLElement>('[data-live="posworth"]')!;
            strong.textContent = `${amt.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${o.symbol}`;
            w.dataset.amount = String(amt);
            if (px !== null) {
              w.textContent = formatPrice(amt * px);
              w.dataset.was = String(amt * px);
            }
            pos.hidden = false;
          };
          window.addEventListener('aretia:holdings', onHoldings);
        }
      }
    }
    const act = el('div', 'wapp-tp__actions');
    if (swapHost) {
      /* the swap card is already on the page */
    } else if (o.onSwap) {
      const swap = el('button', 'wapp__btn wapp__btn--primary', `Swap into ${o.symbol}`);
      swap.type = 'button';
      swap.addEventListener('click', () => o.onSwap?.());
      act.append(swap);
    } else act.append(el('p', 'wapp__fine', `Swaps on ${net} are switched off at the moment, so this token can be inspected but not traded here.`));
    if (act.childElementCount > 0) side.insertBefore(act, side.firstChild);
    side.append(el('h3', 'wapp-tp__pair', d ? `${d.baseSymbol} / ${d.quoteSymbol}` : o.symbol), el('p', 'wapp__fine', `${net}${d?.dex ? ` · ${d.dex}` : ''}`));
    if (problem || !d) {
      side.append(el('p', 'wapp__fine', problem ?? 'No numbers were found for this pool.'));
    } else {
      const changes = el('div', 'wapp-tp__quad');
      for (const w of WINDOWS) {
        const n = d.change[w];
        const c = stat(LABEL[w], formatChange(n), undefined, `c-${w}`);
        c.classList.add(n === null ? 'is-flat' : n > 0 ? 'is-up' : n < 0 ? 'is-down' : 'is-flat');
        changes.append(c);
      }
      const sum = (r: Record<Win, number | null>): number | null => (r.h24 === null ? null : r.h24);
      const buys = sum(d.buys);
      const sells = sum(d.sells);
      const txns = buys === null || sells === null ? null : buys + sells;
      const stats = root.querySelector<HTMLElement>('[data-tp-stats]');
      tabSym = d.baseSymbol || '';
      tabTitle(d.marketCapUsd);
      if (stats) {
        stats.replaceChildren(stat(`Price ${d.quoteSymbol}`, nativePrice(d), undefined, 'pq'), stat('Liquidity', compactUsd(d.liquidityUsd), undefined, 'liq'), stat('FDV', compactUsd(d.fdvUsd), undefined, 'fdv'), stat('Market cap', compactUsd(d.marketCapUsd), undefined, 'mcap'), stat('Txns 24H', compactCount(txns), undefined, 'txns'), stat('Buys', compactCount(buys), 'is-up', 'buys'), stat('Sells', compactCount(sells), 'is-down', 'sells'));
      }
      const vol = el('div', 'wapp-tp__duo');
      vol.append(stat('Volume 24H', compactUsd(d.volumeUsd.h24), undefined, 'vol24'), stat('Pool age', formatAge(d.ageMs)));
      side.append(changes, vol);
      if (d.links.length > 0) {
        const links = el('div', 'wapp-tp__links');
        for (const l of d.links) {
          // A small round icon; its name shows on hover and is read out by screen readers.
          const a = el('a', `wapp-tp__link is-${linkKind(l.label, l.url)}`);
          a.innerHTML = linkIconSvg(linkKind(l.label, l.url));
          a.title = l.label;
          a.setAttribute('aria-label', l.label);
          a.href = l.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer nofollow';
          links.append(a);
        }
        side.append(links);
      }
    }
    // Pool details sit with the chart that was opened: when the pool opened, what is in it, and the addresses.
    side.append(poolDetailsGroup({ chain: o.chain, address: o.address, pool, ageMs: d?.ageMs ?? null }, d));
    side.append(el('p', 'wapp__fine', 'Anyone can create a token, and Aretia does not endorse the tokens listed. Liquidity can be withdrawn by whoever put it there.'));
  }

  /** Writes one number into the page ("price", "liq"...), returning its element when the text changed. */
  function putText(key: string, value: string): HTMLElement | null {
    const host = root.querySelector<HTMLElement>(`[data-live="${key}"]`);
    const v = host && host.classList.contains('wapp-tp__stat') ? host.querySelector<HTMLElement>('.wapp-tp__v') : host;
    if (!v || v.textContent === value) return null;
    v.textContent = value;
    return v;
  }
  /** Shows the price, flashing it green or red when it moved. */
  function showPrice(usd: number | null): void {
    const moved = putText('price', formatPrice(usd));
    if (moved) {
      const prev = Number(moved.dataset.was);
      moved.classList.remove('is-tick-up', 'is-tick-down');
      void moved.offsetWidth;
      if (Number.isFinite(prev) && usd !== null && prev !== usd) moved.classList.add(usd > prev ? 'is-tick-up' : 'is-tick-down');
    }
    const price = root.querySelector<HTMLElement>('[data-live="price"]');
    if (price && usd !== null) price.dataset.was = String(usd);
    // Your position's dollar value moves with the price, flashing the same way.
    const w = root.querySelector<HTMLElement>('[data-live="posworth"]');
    const amt = Number(w?.dataset.amount);
    if (w && usd !== null && Number.isFinite(amt) && amt > 0) {
      const worth = amt * usd;
      const text = formatPrice(worth);
      if (w.textContent !== text) {
        const prev = Number(w.dataset.was);
        w.textContent = text;
        w.classList.remove('is-tick-up', 'is-tick-down');
        void w.offsetWidth;
        if (Number.isFinite(prev) && prev !== worth) w.classList.add(worth > prev ? 'is-tick-up' : 'is-tick-down');
      }
      w.dataset.was = String(worth);
    }
  }
  function showChange(day: number | null): void {
    putText('chg24', formatChange(day));
    const chgEl = root.querySelector<HTMLElement>('[data-live="chg24"]');
    if (chgEl) chgEl.className = `wapp-tp__chg ${day === null ? '' : day >= 0 ? 'is-up' : 'is-down'}`;
  }

  /** The last reading of the pool's numbers, which the chain's price is measured against (24-hour open, value per dollar of price). */
  let basis: { price: number; open24: number | null; fdv: number | null; mcap: number | null } | null = null;
  /** When the chain's price last reached the page: while it is arriving, the slower reading never overwrites the price, its change or the values that follow it. */
  let chainAt = 0;
  let stopChain: (() => void) | undefined;
  const chainFresh = (): boolean => Date.now() - chainAt < 3_000;

  /** The price read from the chain (about twice a second): the price itself, the 24-hour change against the day's opening price, and the values that follow the price. */
  function applyChain(p: number): void {
    if (!basis || !(p > 0)) return;
    chainAt = Date.now();
    showPrice(p);
    if (basis.open24 !== null) showChange((p / basis.open24 - 1) * 100);
    if (basis.fdv !== null) putText('fdv', compactUsd((basis.fdv / basis.price) * p));
    if (basis.mcap !== null) putText('mcap', compactUsd((basis.mcap / basis.price) * p));
    if (basis.mcap !== null) tabTitle((basis.mcap / basis.price) * p);
  }

  /** Writes a fresh reading into the numbers already on the page, flashing the price when it moved. Nothing is rebuilt, so the chart and the swap card are not touched. */
  function applyLive(d: PairDetail): void {
    const text = putText;
    setBasis(d);
    const fresh = chainFresh();
    if (!fresh) showPrice(d.priceUsd);
    if (!fresh) {
      showChange(d.change.h24);
      text('fdv', compactUsd(d.fdvUsd));
      text('mcap', compactUsd(d.marketCapUsd));
    }
    text('pq', nativePrice(d));
    text('liq', compactUsd(d.liquidityUsd));
    const buys = d.buys.h24;
    const sells = d.sells.h24;
    text('txns', compactCount(buys === null || sells === null ? null : buys + sells));
    text('buys', compactCount(buys));
    text('sells', compactCount(sells));
    text('vol24', compactUsd(d.volumeUsd.h24));
    for (const w of WINDOWS) {
      const n = d.change[w];
      text(`c-${w}`, formatChange(n));
      const host = root.querySelector<HTMLElement>(`[data-live="c-${w}"]`);
      if (host) {
        host.classList.remove('is-up', 'is-down', 'is-flat');
        host.classList.add(n === null ? 'is-flat' : n > 0 ? 'is-up' : n < 0 ? 'is-down' : 'is-flat');
      }
    }
  }

  /** Remembers the numbers the chain's price is measured against. */
  function setBasis(d: PairDetail): void {
    const h = d.change.h24;
    basis = d.priceUsd !== null && d.priceUsd > 0 ? { price: d.priceUsd, open24: h !== null && h > -100 ? d.priceUsd / (1 + h / 100) : null, fdv: d.fdvUsd, mcap: d.marketCapUsd } : null;
  }

  /** Every few seconds, while the page is open and the tab is shown, the pool's numbers are read again (the chart's own last candle already follows the price every second). */
  let liveTimer: ReturnType<typeof setInterval> | undefined;
  function startLive(mine: number, pool: string, ctl: AbortController): void {
    clearInterval(liveTimer);
    let busy = false;
    liveTimer = setInterval(() => {
      if (mine !== seq || ctl.signal.aborted) return clearInterval(liveTimer);
      if (busy || document.hidden || root.hidden) return;
      busy = true;
      void fetchPairDetail(lastChain, pool, undefined, undefined, ctl.signal)
        .then((d) => {
          if (mine === seq) applyLive(d);
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    }, 5_000);
  }
  let lastChain: ChainId = 'solana';

  async function open(o: TokenPageOptions): Promise<void> {
    const mine = ++seq;
    active?.abort();
    const ctl = new AbortController();
    active = ctl;
    stopChain?.();
    stopChain = undefined;
    basis = null;
    chainAt = 0;
    chartPool = '';
    const parts = skeleton(o);
    root.hidden = false;
    // A refresh on a token address hid Discover until now (pages/wallet/index.astro).
    document.documentElement.classList.remove('pre-token');
    // Kept on this device so the search box can offer it again (walletRecentTokens.ts).
    rememberToken({ chain: o.chain, address: o.address, symbol: o.symbol, name: o.name ?? '', icon: o.icon ?? null });
    try {
      // The price service is shared and sometimes busy: a failed lookup is tried again twice, a little later each time, before giving up.
      const info = await (async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await finder.find(o.chain, o.address, ctl.signal, attempt > 0);
          } catch (e) {
            const busy = e instanceof Error && /could not be reached|busy|answered 5/.test(e.message);
            if (!busy || attempt >= 2 || ctl.signal.aborted || mine !== seq) throw e;
            parts.chart.replaceChildren(el('p', 'wapp__fine', 'The price service is busy. Trying again…'));
            await new Promise((r) => setTimeout(r, attempt === 0 ? 1500 : 4000));
          }
        }
      })();
      if (mine !== seq) return;
      // The pool's numbers are read while the chart starts, instead of one after the other.
      const detailP = pairDetail(o.chain, info.pool);
      const quote = info.targetIsBase === false ? info.baseSymbol : info.quoteSymbol;
      drawChart(o, parts, info.pool, quote ?? null, info.priceUsd ?? null);
      // The numbers from last time show at once; the fresh read below replaces them.
      const kept = keptDetail(o.chain, info.pool);
      if (kept) fill(o, parts, info.pool, kept, null);
      let detail: PairDetail | null = null;
      let problem: string | null = null;
      try {
        detail = await detailP;
      } catch (e) {
        problem = e instanceof Error ? e.message : 'The numbers could not be loaded.';
      }
      if (mine !== seq) return;
      fill(o, parts, info.pool, detail, problem);
      lastChain = o.chain;
      if (detail) {
        startLive(mine, info.pool, ctl);
        setBasis(detail);
        // The price, its change and the values that follow it come from the pool itself, read through the chain's public node (shared with the chart).
        stopChain = watchChainPrice({ chain: o.chain, pool: info.pool, target: o.address, visible: () => !root.hidden }, applyChain);
      }
    } catch (e) {
      if (mine !== seq) return;
      const retry = el('button', 'wapp__btn wapp__btn--ghost', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => void open(o));
      parts.chart.replaceChildren(el('p', 'wapp__fine', e instanceof Error ? e.message : 'No trading pool was found for this token yet. Brand-new tokens can take a few minutes to appear.'), retry);
      parts.side.replaceChildren(...(swapHost ? [swapHost] : []), el('p', 'wapp__fine', 'No market numbers yet.'));
      if (o.onSwap && !swapHost) {
        const swap = el('button', 'wapp__btn wapp__btn--primary', `Swap into ${o.symbol}`);
        swap.type = 'button';
        swap.addEventListener('click', () => o.onSwap?.());
        parts.side.append(swap);
      }
    }
  }

  // The tab reads like pump.fun's: "EARTH $5.6K | Aretia" (symbol and market cap), and goes back when the page closes (owner 2026-12-18).
  let tabSym = '';
  const pageTitle = document.title;
  function tabTitle(mcap: number | null): void {
    if (!tabSym) return;
    document.title = `${tabSym}${mcap !== null && mcap > 0 ? ` ${compactUsd(mcap)}` : ''} | Aretia`;
  }
  function close(): void {
    tabSym = '';
    document.title = viewTitle(appHash()) ?? pageTitle;
    seq++;
    clearInterval(liveTimer);
    stopChain?.();
    stopChain = undefined;
    active?.abort();
    tv?.dispose();
    tv = null;
    chartPool = '';
    trades?.dispose();
    trades = null;
    unmountSwap?.();
    unmountSwap = undefined;
    swapHost = null;
    root.replaceChildren();
    root.hidden = true;
  }

  /**
   * Starts reading a token before its page is opened (a finger landing on its row), so the pool, its numbers and the chart library
   * are usually there by the time the page shows. Safe to call often and to ignore.
   */
  function prefetch(chain: ChainId, address: string): void {
    void loadChartingLibrary().catch(() => undefined);
    void finder
      .find(chain, address)
      .then((info) => {
        // The chart's first candles too (owner 2026-12-25), into the store the chart reads, so it draws the moment the page opens.
        try {
          createPoolDatafeed({ chain, pool: info.pool, label: '', currency: 'usd', target: address }, { viaServer: '/api/swings-ohlcv', cancelled: () => false }).warm?.('15');
        } catch {
          // Not needed: the chart reads them itself.
        }
        // And its trades table.
        prefetchTrades(chain, info.pool);
        return pairDetail(chain, info.pool);
      })
      .catch(() => undefined);
  }

  root.hidden = true;
  return { element: root, open, close, prefetch };
}

/**
 * Wide screens: the network's busiest tokens down the left of a token page, from Aretia's own index, with search and Volume / Gainers /
 * Losers. The open token is highlighted; another is a click away. Redrawn every 5 seconds, read again every 30.
 */
/** The side list's last rows per network, so another token page opens with it already full. */
const railCache = new Map<ChainId, MarketRow[]>();

function mountRail(grid: HTMLElement, chain: ChainId, current: string, launched = false): void {
  grid.classList.add('has-rail');
  const rail = el('nav', 'wpd-rail wapp-tp__rail');
  rail.setAttribute('aria-label', launched ? 'Tokens created on Aretia' : 'Tokens');
  const find = el('input', 'wpd-rail__find');
  find.type = 'search';
  find.placeholder = launched ? 'Search Aretia tokens' : 'Search tokens';
  find.setAttribute('aria-label', find.placeholder);
  const tabs = el('div', 'wpd-rail__tabs');
  type RailSort = 'new' | 'volume' | 'gainers' | 'losers';
  const TAB_NAME: Readonly<Record<RailSort, string>> = { new: 'New', volume: 'Volume', gainers: 'Gainers', losers: 'Losers' };
  const kinds: readonly RailSort[] = launched ? ['new', 'volume', 'gainers'] : ['volume', 'gainers', 'losers'];
  let sortBy: RailSort = kinds[0]!;
  const btns = kinds.map((k) => {
    const b = el('button', 'wpd-rail__tab', TAB_NAME[k]);
    b.type = 'button';
    b.addEventListener('click', () => {
      sortBy = k;
      draw();
    });
    return b;
  });
  tabs.append(...btns);
  const list = el('div', 'wpd-rail__list');
  rail.append(...(launched ? [el('strong', 'wpd-rail__head', 'Created on Aretia')] : []), find, tabs, list);
  grid.prepend(rail);
  let rows: MarketRow[] = [];
  const same = (r: MarketRow): boolean => r.chain === chain && r.address.toLowerCase() === current.toLowerCase();
  const draw = (): void => {
    btns.forEach((b, i) => b.setAttribute('aria-pressed', String(kinds[i] === sortBy)));
    const q = find.value.trim().toLowerCase();
    const seen = new Set<string>();
    const shown = rows
      .filter((r) => !seen.has(`${r.chain}:${r.address.toLowerCase()}`) && seen.add(`${r.chain}:${r.address.toLowerCase()}`))
      .filter((r) => !q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || r.address.toLowerCase() === q)
      .sort((a, b) => {
        const ca = a.change.h24 ?? null;
        const cb = b.change.h24 ?? null;
        if (sortBy === 'new') return (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity) || 0;
        if (sortBy === 'volume') return (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0);
        if (sortBy === 'gainers') return (cb ?? -1e9) - (ca ?? -1e9);
        return (ca ?? 1e9) - (cb ?? 1e9);
      })
      .slice(0, 80);
    if (shown.length === 0) {
      list.replaceChildren(el('p', 'wpd-rail__empty', rows.length ? 'No match.' : 'Loading tokens…'));
      return;
    }
    list.replaceChildren(
      ...shown.map((r) => {
        const a = el('a', `wpd-rail__row${same(r) ? ' is-on' : ''}`);
        a.setAttribute('href', walletTokenPath(r.chain, r.address));
        // Opens in place (owner 2026-12-24): the chart and the swap box change, the page does not load again. A new tab still works.
        a.addEventListener('click', (e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          // In the Aretia list the next token keeps this list and the way back to Launch Box.
          const from = launched ? tokenOrigin(chain, current) : null;
          if (from) openTokenFrom(r.chain, r.address, from);
          else location.hash = marketsHash(r.chain, r.address);
        });
        const pic = el('span', 'wpp-pic');
        pic.style.width = pic.style.height = '24px';
        // Every row gets a picture: the index's, then DexScreener's (fetched below), then Trust Wallet's collection; letters only if all fail.
        const tries = [r.icon ?? cachedLogo(r.chain, r.address) ?? nativeLogo(r.chain, r.address), fallbackLogo(r.chain, r.address)].filter((u): u is string => !!u);
        const letters = (): void => void pic.replaceChildren(el('span', 'wpp-pic__letters', r.symbol.slice(0, 3)));
        if (tries.length) {
          const img = el('img');
          img.alt = '';
          img.loading = 'lazy';
          let i = 0;
          img.src = tries[0]!;
          img.addEventListener('error', () => (++i < tries.length ? (img.src = tries[i]!) : letters()));
          pic.append(img);
        } else letters();
        const c = r.change.h24 ?? null;
        const name = el('span', 'wpd-rail__name');
        name.append(el('strong', '', r.symbol), el('small', '', launched && r.volume24hUsd === null ? 'No trades yet' : `Vol ${compactUsd(r.volume24hUsd ?? 0)}`));
        const nums = el('span', 'wpd-rail__nums');
        nums.append(el('strong', '', r.priceUsd === null ? '—' : formatPrice(r.priceUsd)), el('small', c === null ? '' : c >= 0 ? 'is-up' : 'is-down', c === null ? '—' : formatChange(c)));
        a.append(pic, name, nums);
        return a;
      }),
    );
  };
  // This read's rows only (the remembered ones are replaced, never mixed with fresher numbers).
  let fresh: MarketRow[] = [];
  const merge = (more: MarketRow[]): void => {
    if (!more.length) return;
    const best = new Map<string, MarketRow>();
    for (const x of [...fresh, ...more]) {
      const k = chain === 'solana' ? x.address : x.address.toLowerCase();
      const had = best.get(k);
      if (!had || (x.volume24hUsd ?? 0) > (had.volume24hUsd ?? 0)) best.set(k, x);
    }
    fresh = rows = [...best.values()];
    railCache.set(chain, rows);
    draw();
  };
  const logos = (): void => {
    // The index has no pictures for most tokens: fetch the missing ones (cached for the session), then redraw.
    const missing = [...rows].sort((x, y) => (y.volume24hUsd ?? 0) - (x.volume24hUsd ?? 0)).filter((x) => !x.icon && !cachedLogo(x.chain, x.address)).map((x) => x.address).slice(0, 80);
    if (launched) {
      // Aretia's tokens are on several networks: each network's pictures are asked for on their own.
      for (const c of new Set(rows.map((x) => x.chain))) {
        const own = rows.filter((x) => x.chain === c && missing.includes(x.address)).map((x) => x.address);
        if (own.length) void ensureLogos(c, own).then((got) => got && draw()).catch(() => undefined);
      }
      return;
    }
    if (missing.length) void ensureLogos(chain, missing).then((got) => got && draw()).catch(() => undefined);
  };
  // Shown at once from the last read of this network (owner 2026-12-18: the side list was slow); trending (small, fast) draws as soon as
  // it lands, and the index's pools (up to 300) join it after, instead of waiting for both.
  rows = launched ? [...keptLaunches()] : railCache.get(chain) ?? [];
  const load = (): void => {
    if (launched) {
      void readLaunches().then((r) => {
        rows = [...r];
        draw();
        logos();
      });
      return;
    }
    fresh = [];
    const t = fetchIndexedRows('trending', chain, Date.now()).catch(() => [] as MarketRow[]).then(merge);
    const all = fetchIndexedPages(chain, Date.now(), { max: 300 }).catch(() => [] as MarketRow[]).then((r) => {
      merge(r);
    });
    void Promise.all([t, all]).then(() => {
      if (!rows.length) draw();
      logos();
    });
  };
  find.addEventListener('input', draw);
  draw();
  load();
  let n = 0;
  const timer = setInterval(() => {
    if (!grid.isConnected) return clearInterval(timer);
    if (document.hidden || document.activeElement === find) return;
    if (++n % 6 === 0) load();
    else draw();
  }, 5000);
}
