/**
 * Launch Box on the web wallet: a Markets-style list of every token created through Aretia Launch, on every chain.
 *
 * The list comes from /api/launchbox (Aretia's own index of the chains plus DexScreener market data and curve progress read from the chain).
 * The table reuses the Markets table's look (the wapp-mt styles and its number formats); the list takes the full width and choosing a row shows that token's chart under it, and the symbol and Trade button open the public token page. Every number is
 * the server's; a token with no pool shows "No market yet", and data that could not be refreshed is marked old.
 */
import { CHAINS } from '../swings/core/types.js';
import { chipSpots, slideChips } from './walletLaunchHub';
import { cachedLogo, registerLogo } from '../swings/tokens/logos.js';
import type { TokenMeta } from '../swings/launchmeta/core.js';
import { fetchTokenMetas } from './walletLaunchMeta';
import { compactUsd, formatAge, formatChange, formatPrice } from '../swings/market/types.js';
import { LAUNCH_CHAINS, creatorPageUrl, creatorStats, sameCreator, defaultSort, tokenKey, viewLaunches, type Filter, type LaunchChain, type LaunchView, type Sort, type SortKey, type Tab } from '../swings/launchbox/core.js';
import { verifiedChecker } from './launchBoxVerified';
import { cleanText } from '../swings/tokens/safeText.js';
import { imitationChip } from '../lib/imitationChip';
import { embedUrl, GECKO_NETWORK } from '../swings/charts/pool.js';
import { trackMarket } from '../swings/mi/clientRows.js';
import { listSkeleton, loadingBlock } from '../lib/loader';
import { mountTvChart, type TvChart } from './walletTvChart';
import { mountTrades, type TradesTable } from './walletTxTable';
import { appHash } from './walletRoute';

export interface LaunchBoxIndexRow {
  chain: LaunchChain;
  updatedAt: number | null;
  expected: number | null;
  indexed: number | null;
  unreadable: number | null;
}
export interface LaunchBoxData {
  setup: 'ok' | 'no-table' | 'not-configured';
  generatedAt: number;
  launches: LaunchView[];
  index: LaunchBoxIndexRow[];
  staleMarket?: boolean;
  marketOk?: boolean;
  stale?: boolean;
}

const TABS: { tab: Tab; label: string; title: string }[] = [
  { tab: 'new', label: 'New', title: 'Newest tokens first' },
  { tab: 'trending', label: 'Trending', title: 'Most traded in the last 24 hours' },
  { tab: 'curve', label: 'On a curve', title: 'Tokens sold on an Aretia Curve' },
  { tab: 'pool', label: 'On a pool', title: 'Tokens with a trading pool' },
];

const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  { key: 'age', label: 'Age', title: 'How long ago the token was created' },
  { key: 'cap', label: 'Mcap', title: 'Market cap, or fully diluted value (FDV) when no market cap is reported' },
  { key: 'price', label: 'Price', title: 'Price in US dollars from its biggest pool' },
  { key: 'change', label: '24H', title: 'Price change over 24 hours' },
  { key: 'liquidity', label: 'Liquidity / curve', title: 'Money in the pool, or how much of an Aretia Curve is sold' },
  { key: 'volume', label: 'Volume', title: 'Trading volume in the last 24 hours' },
];

/** Every column is drawn, in this order. */
const TABLE_COLUMNS = COLUMNS;

/** The three headline numbers over the list. Pure: a missing figure adds nothing, and nothing is invented. */
export function launchStats(rows: readonly Pick<LaunchView, 'volume24hUsd' | 'liquidityUsd'>[]): { tokens: number; volumeUsd: number | null; liquidityUsd: number | null } {
  const sum = (pick: (r: Pick<LaunchView, 'volume24hUsd' | 'liquidityUsd'>) => number | null): number | null => {
    const have = rows.map(pick).filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);
    return have.length === 0 ? null : have.reduce((a, b) => a + b, 0);
  };
  return { tokens: rows.length, volumeUsd: sum((r) => r.volume24hUsd), liquidityUsd: sum((r) => r.liquidityUsd) };
}

const CURVE_LABEL: Record<string, string> = { trading: 'On curve', soldOut: 'Curve full', migrated: 'Left the curve', aborted: 'Curve unwound' };
const REFRESH_MS = 60_000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The token page for a row, on this site. */
export const tokenHref = (r: Pick<LaunchView, 'chain' | 'address'>): string => `/token#/${r.chain}/${r.chain === 'solana' ? r.address : r.address.toLowerCase()}`;

export function ago(ms: number | null, now: number): string {
  if (ms === null) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172_800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

function logo(r: LaunchView): HTMLElement {
  const letters = el('span', 'wapp-avatar wapp-mt__logo', ([...cleanText(r.symbol, 32)].slice(0, 2).join('') || '?').toUpperCase());
  const url = cachedLogo(r.chain, r.address);
  if (!url || !(/^https:\/\//.test(url) || url.startsWith('/'))) return letters;
  const img = el('img', 'wapp-avatar wapp-mt__logo');
  img.alt = '';
  img.width = 32;
  img.height = 32;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.addEventListener('error', () => img.replaceWith(letters), { once: true });
  return img;
}

function num(label: string, text: string, cls = ''): HTMLTableCellElement {
  const td = el('td', `wapp-mt__num ${cls}`.trim(), text);
  td.dataset.label = label;
  return td;
}

/** The price cell says plainly when there is nothing to price. */
function priceText(r: LaunchView): { text: string; muted: boolean } {
  // A price from a pool against an unknown token is that token's word only: say what it is quoted in.
  if (r.priceUsd !== null && r.pool && r.pool.quoteMajor === false) return { text: `${formatPrice(r.priceUsd)} in ${r.pool.quoteSymbol || 'an unknown token'}`, muted: true };
  if (r.priceUsd !== null) return { text: formatPrice(r.priceUsd), muted: false };
  if (r.market === 'unavailable') return { text: 'Unavailable', muted: true };
  return { text: r.curve ? 'On curve' : 'No market yet', muted: true };
}

/** The price on its own; the 24-hour change has its own column. */
function priceCell(price: { text: string; muted: boolean }): HTMLTableCellElement {
  return num('Price', price.text, price.muted ? 'wapp-lb__muted' : '');
}

/** The 24-hour change in green or red; a dash when there is no price to compare. */
function changeCell(price: { muted: boolean }, change: number | null): HTMLTableCellElement {
  if (change === null || price.muted) return num('24H', '–', 'wapp-lb__muted');
  return num('24H', formatChange(change), `wapp-lb__chg ${change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}`.trim());
}

function liquidityCell(r: LaunchView): HTMLTableCellElement {
  const td = num('Liquidity / curve', r.liquidityUsd !== null ? compactUsd(r.liquidityUsd) : '–');
  if (r.liquidityUsd === null && r.curve) {
    td.textContent = '';
    const bar = el('span', 'wapp-lb__bar');
    const fill = el('span', 'wapp-lb__fill');
    fill.style.width = `${Math.max(2, Math.min(100, r.curve.progressPct))}%`;
    bar.append(fill);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `Curve ${r.curve.progressPct.toFixed(0)} percent sold`);
    td.append(bar, el('small', 'wapp-lb__curve', `${r.curve.progressPct.toFixed(r.curve.progressPct < 10 ? 1 : 0)}% · ${CURVE_LABEL[r.curve.status] ?? r.curve.status}`));
  } else if (r.liquidityUsd !== null && r.curve && r.curve.status === 'trading') {
    td.append(el('small', 'wapp-lb__curve', `${r.curve.progressPct.toFixed(0)}% on curve`));
  }
  return td;
}

/** What the chart pane shows for a token: its pool's chart, or the plain reason there is none. Pure. */
export function chartPlan(r: Pick<LaunchView, 'pool' | 'curve'>): { kind: 'pool'; pool: string } | { kind: 'none'; why: string } {
  if (r.pool?.address) return { kind: 'pool', pool: r.pool.address };
  return { kind: 'none', why: r.curve ? 'This token is still sold on an Aretia Curve and has no trading pool yet, so there is no price chart. Its page shows how much of the curve is sold.' : 'This token has no trading pool yet, so there is no chart to show.' };
}

export interface TableHandlers {
  sort: Sort;
  onSort(key: SortKey): void;
  /** A row was chosen: its chart is shown beside the list. */
  open(r: LaunchView): void;
  /** The row whose chart is showing, marked in the list. */
  selectedKey?: string | null;
  isVerified: ((chain: LaunchChain, address: string) => boolean) | null;
  /** The description and links the token's creator saved with Aretia, when known. */
  meta?: (r: LaunchView) => TokenMeta | undefined;
  /** The @username a creator chose with Aretia, when known (without the @). */
  creatorName?: (address: string) => string | null;
  now: number;
}

export function launchTable(rows: readonly LaunchView[], h: TableHandlers): HTMLElement {
  const wrap = el('div', 'wapp-mt wapp-lb__table');
  const table = el('table', 'wapp-mt__table');
  const head = el('thead');
  const hr = el('tr');
  hr.append(Object.assign(el('th', 'wapp-mt__rank', '#')), el('th', 'wapp-mt__tokenhead', 'Token'));
  for (const c of TABLE_COLUMNS) {
    const th = el('th', 'wapp-mt__numhead');
    th.title = c.title;
    const b = el('button', 'wapp-mt__sort', c.label);
    b.type = 'button';
    const active = h.sort.key === c.key;
    th.setAttribute('aria-sort', active ? (h.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    if (active) b.append(el('span', 'wapp-mt__arrow', h.sort.dir === 'asc' ? ' ▲' : ' ▼'));
    b.addEventListener('click', () => h.onSort(c.key));
    th.append(b);
    hr.append(th);
  }
  hr.append(el('th', 'wapp-lb__acthead'));
  head.append(hr);
  const body = el('tbody');
  rows.forEach((r, i) => {
    const key = tokenKey(r.chain, r.address);
    const tr = el('tr', `wapp-mt__row wapp-lb__row${h.selectedKey === key ? ' is-selected' : ''}`);
    tr.tabIndex = 0;
    tr.dataset.k = key;
    tr.setAttribute('role', 'button');
    tr.setAttribute('aria-pressed', String(h.selectedKey === key));
    const symbol = cleanText(r.symbol, 32);
    const name = cleanText(r.name, 64);
    tr.setAttribute('aria-label', `${symbol || 'Token'} on ${CHAINS[r.chain].name}: show chart`);
    tr.addEventListener('click', () => h.open(r));
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        h.open(r);
      }
    });
    tr.append(el('td', 'wapp-mt__rank', String(i + 1)));
    const tok = el('td', 'wapp-mt__token');
    const chain = el('img', 'wapp-mt__chain');
    chain.alt = CHAINS[r.chain].name;
    chain.title = CHAINS[r.chain].name;
    chain.width = 14;
    chain.height = 14;
    chain.src = `/assets/chains/${r.chain}.png`;
    const names = el('span', 'wapp-mt__names');
    const line = el('span', 'wapp-mt__line');
    const link = el('a', 'wapp-lb__link');
    link.href = tokenHref(r);
    link.append(el('strong', '', symbol || '?'));
    link.addEventListener('click', (e) => e.stopPropagation());
    line.append(link);
    if (h.isVerified?.(r.chain, r.address)) {
      const v = el('span', 'wapp-lb__verified', '✓');
      v.title = 'Verified by Aretia';
      v.setAttribute('role', 'img');
      v.setAttribute('aria-label', 'Verified');
      line.append(v);
    }
    const imitates = imitationChip(r.chain, r.address, symbol, name);
    if (imitates) line.append(imitates);
    names.append(line, el('small', 'wapp-mt__fullname', `${name || 'No name given'} · ${CHAINS[r.chain].name}`));
    if (r.creator) {
      const uname = h.creatorName?.(r.creator) ?? null;
      const by = el('a', 'wapp-lb__by', uname ? `by @${uname}` : `by ${r.creator.slice(0, 4)}…${r.creator.slice(-4)}`);
      by.href = `#/launchbox/creator/${uname ? `@${uname}` : encodeURIComponent(r.creator)}`;
      by.title = 'All tokens by this creator';
      by.addEventListener('click', (e) => e.stopPropagation());
      names.append(by);
    }
    // Phones: one quiet line under the name, the market cap and the age (the other figures are left out there).
    // "No market yet" is said once, in the price's place; this line then only carries the age.
    names.append(el('small', 'wapp-lb__psub', [r.capUsd !== null ? `${compactUsd(r.capUsd)} MC` : r.curve ? 'On a curve' : '', r.createdAt === null ? '' : formatAge(h.now - r.createdAt)].filter(Boolean).join(' · ')));
    const meta = h.meta?.(r);
    if (meta?.description) names.append(el('small', 'wapp-mt__fullname wapp-lb__desc', meta.description.replace(/\s+/g, ' ')));
    const links = meta ? ([['Website', meta.website], ['X', meta.x], ['Telegram', meta.telegram]] as const).filter(([, u]) => u) : [];
    if (links.length > 0) {
      const row = el('small', 'wapp-mt__fullname wapp-lb__links');
      for (const [label, url] of links) {
        const a = el('a', '', label);
        a.href = url!;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow ugc';
        a.addEventListener('click', (e) => e.stopPropagation());
        row.append(a);
      }
      names.append(row);
    }
    const kind = r.curve ? CURVE_LABEL[r.curve.status] ?? 'Curve' : r.pool ? (r.pool.dex ? cleanText(r.pool.dex, 24) : 'Pool') : null;
    if (kind) names.append(el('span', `wapp-lb__tag${r.curve ? ' is-curve' : ''}`, kind));
    const cell = el('div', 'wapp-mt__cell');
    const pic = el('span', 'wapp-lb__pic');
    pic.append(logo(r), chain);
    cell.append(pic, names);
    tok.append(cell);
    tr.append(tok);
    const price = priceText(r);
    const cap = num(r.capKind === 'fdv' ? 'FDV' : 'Mcap', compactUsd(r.capUsd));
    if (r.capKind === 'fdv') cap.setAttribute('title', 'Fully diluted value: no market cap is reported for this token');
    tr.append(
      num('Age', r.createdAt === null ? '–' : formatAge(h.now - r.createdAt)),
      cap,
      priceCell(price),
      changeCell(price, r.change24h),
      liquidityCell(r),
      num('Volume', compactUsd(r.volume24hUsd)),
    );
    const act = el('td', 'wapp-lb__act');
    const go = el('a', 'wapp-lb__go');
    const bolt = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    bolt.setAttribute('viewBox', '0 0 16 16');
    bolt.setAttribute('width', '13');
    bolt.setAttribute('height', '13');
    bolt.setAttribute('aria-hidden', 'true');
    const boltPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    boltPath.setAttribute('d', 'M9.2 1 3 9h4l-.8 6L13 6.8H8.8z');
    boltPath.setAttribute('fill', 'currentColor');
    bolt.append(boltPath);
    go.append(bolt, document.createTextNode('Trade'));
    go.href = tokenHref(r);
    go.setAttribute('aria-label', `Open ${symbol || 'token'} to trade`);
    go.addEventListener('click', (e) => e.stopPropagation());
    act.append(go);
    tr.append(act);
    body.append(tr);
  });
  table.append(head, body);
  wrap.append(table);
  return wrap;
}

const LB_CHIP = '.wapp-lb__chains > [data-net]';

export interface LaunchBoxOptions {
  fetchImpl?: typeof fetch;
  navigate?(href: string): void;
  goLaunch(): void;
}

export function initLaunchBox(o: LaunchBoxOptions): { onShow(): void } {
  const root = document.querySelector<HTMLElement>('[data-lb-root]');
  if (!root) return { onShow() {} };
  const doFetch: typeof fetch = o.fetchImpl ?? ((input, init) => fetch(input, init));
  const filter: Filter = { tab: 'new', chain: '', query: '' };
  let sort: Sort | null = null;
  let data: LaunchBoxData | null = null;
  let failed = false;
  let loading = false;
  let timer: number | null = null;
  let verified: ReturnType<typeof verifiedChecker> | undefined;
  /** Pictures, descriptions and links saved with Aretia, by token. Asked once per token; a token with none is simply shown without. */
  const metas = new Map<string, TokenMeta>();
  const asked = new Set<string>();

  async function loadMetas(): Promise<void> {
    if (!data || data.setup !== 'ok') return;
    let any = false;
    for (const chain of LAUNCH_CHAINS) {
      const addrs = data.launches.filter((l) => l.chain === chain && !asked.has(`${chain}:${l.address}`)).map((l) => l.address);
      if (addrs.length === 0) continue;
      for (const a of addrs) asked.add(`${chain}:${a}`);
      for (const [a, m] of await fetchTokenMetas(chain, addrs, doFetch)) {
        metas.set(`${chain}:${a}`, m);
        if (m.image) registerLogo(chain, a, m.image);
        any = true;
      }
    }
    if (any && root!.contains(listHost)) renderList();
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    try {
      const res = await doFetch('/api/launchbox', { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      data = (await res.json()) as LaunchBoxData;
      failed = false;
      void askNames();
    } catch {
      failed = true;
    } finally {
      loading = false;
      // Only the numbers are redrawn: rebuilding the controls would take the cursor out of the search box every minute.
      if (root!.contains(listHost)) refreshData();
      else render();
      void loadMetas();
    }
  }

  function status(): HTMLElement | null {
    if (!data || data.setup !== 'ok') return null;
    const now = Date.now();
    const notes: string[] = [];
    if (failed) notes.push('Could not refresh just now. Showing the last list.');
    if (data.stale) notes.push('The server could not refresh this list, so it may be out of date.');
    if (data.staleMarket) notes.push('Prices could not be refreshed from the market source, so the numbers shown may be old.');
    if (data.marketOk === false) notes.push('The market source did not answer, so prices, volume and liquidity are not shown right now.');
    const lagging = data.index.filter((i) => i.updatedAt === null || now - i.updatedAt > 3_600_000);
    if (lagging.length > 0) notes.push(`The index of ${lagging.map((i) => CHAINS[i.chain].name).join(', ')} has not been updated for over an hour, so the newest tokens there may be missing.`);
    const missing = data.index.filter((i) => i.expected !== null && i.indexed !== null && i.indexed < i.expected);
    if (missing.length > 0) notes.push(`Still filling in older tokens: ${missing.map((i) => `${CHAINS[i.chain].name} ${i.indexed} of ${i.expected}`).join(', ')}.`);
    if (notes.length === 0) return null;
    const box = el('div', 'wapp-lb__note');
    box.setAttribute('role', 'status');
    for (const n of notes) box.append(el('p', '', n));
    return box;
  }

  function empty(title: string, text: string, withButton: boolean): HTMLElement {
    const box = el('div', 'wapp-lb__empty');
    box.append(el('h3', '', title), el('p', '', text));
    if (withButton) {
      const b = el('button', 'wapp__btn wapp__btn--primary', 'Launch a token');
      b.type = 'button';
      b.addEventListener('click', () => o.goLaunch());
      box.append(b);
    }
    return box;
  }

  function controls(): HTMLElement {
    const bar = el('div', 'wapp-lb__bar');
    const tabs = el('div', 'wapp-lb__tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Show');
    for (const t of TABS) {
      const b = el('button', 'wapp-lb__tab', t.label);
      b.type = 'button';
      b.title = t.title;
      b.setAttribute('aria-pressed', String(filter.tab === t.tab));
      b.addEventListener('click', () => {
        filter.tab = t.tab;
        sort = null;
        render();
      });
      tabs.append(b);
    }
    const chains = el('div', 'wapp__seg wapp-lb__chains');
    chains.setAttribute('role', 'group');
    chains.setAttribute('aria-label', 'Network');
    for (const c of ['' as const, ...LAUNCH_CHAINS]) {
      const b = el('button', 'wapp__chip wapp__chip--btn', c === '' ? 'All networks' : '');
      if (c !== '') {
        // A network is shown by its logo; its name stays for screen readers and as a tooltip.
        const img = el('img', 'wapp-lb__chainlogo');
        img.alt = '';
        img.width = 20;
        img.height = 20;
        img.src = `/assets/chains/${c}.png`;
        b.classList.add('wapp-lb__chainchip');
        b.title = CHAINS[c].name;
        b.setAttribute('aria-label', CHAINS[c].name);
        // The name shows beside the logo once the network is chosen (phones; see wallet/index.astro).
        b.append(img, el('span', 'wapp-lb__chainname', CHAINS[c].name));
      }
      b.dataset.net = c || 'all';
      b.type = 'button';
      b.setAttribute('aria-pressed', String(filter.chain === c));
      b.addEventListener('click', () => {
        if (filter.chain === c) return;
        const before = chipSpots(chains, LB_CHIP);
        filter.chain = c;
        render();
        const now = root?.querySelector<HTMLElement>('.wapp-lb__chains');
        if (now) slideChips(now, before, LB_CHIP, `${LB_CHIP}[aria-pressed='true']`);
      });
      chains.append(b);
    }
    const search = el('input', 'wapp__input wapp-lb__search');
    search.type = 'search';
    search.placeholder = 'Search by name, symbol or address';
    search.setAttribute('aria-label', 'Search Launch Box');
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.value = filter.query;
    search.addEventListener('input', () => {
      filter.query = search.value;
      renderList();
    });
    const sortSel = el('select', 'wapp__input wapp-lb__sort');
    sortSel.setAttribute('aria-label', 'Sort by');
    const cur = sort ?? defaultSort(filter.tab);
    for (const c of COLUMNS) {
      for (const dir of ['desc', 'asc'] as const) {
        const opt = el('option', '', `${c.key === 'age' ? (dir === 'desc' ? 'Newest first' : 'Oldest first') : `${c.label}: ${dir === 'desc' ? 'high to low' : 'low to high'}`}`);
        opt.value = `${c.key}:${dir}`;
        if (cur.key === c.key && cur.dir === dir) opt.selected = true;
        sortSel.append(opt);
      }
    }
    sortSelect = sortSel;
    sortSel.addEventListener('change', () => {
      const [key, dir] = sortSel.value.split(':') as [SortKey, 'asc' | 'desc'];
      sort = { key, dir };
      renderList();
    });
    const tools = el('div', 'wapp-lb__tools');
    tools.append(chains, search, sortSel);
    bar.append(tabs, tools);
    return bar;
  }

  const listHost = el('div', 'wapp-lb__list');
  /** The chart of the chosen token, beside the list. */
  const chartHost = el('aside', 'wapp-lb__chart');
  chartHost.setAttribute('aria-label', 'Token chart');
  let chosen: LaunchView | null = null;
  let chosenKey: string | null = null;
  let tvChart: TvChart | null = null;
  let tradesTable: TradesTable | null = null;

  function disposeChart(): void {
    tvChart?.dispose();
    tradesTable?.dispose();
    tvChart = null;
    tradesTable = null;
    shownChart = null;
  }
  /** What the chart pane is drawn for, so a refresh of the list does not rebuild a chart that is already showing. */
  let shownChart: string | null = null;

  /** Shows the chosen token's chart (or says why there is none) in the pane beside the list. */
  function showChosen(): void {
    const r = chosen;
    if (!r) {
      disposeChart();
      chartHost.replaceChildren(el('p', 'wapp__fine wapp-lb__chartempty', 'Choose a token in the list to see its chart.'));
      return;
    }
    const symbol = cleanText(r.symbol, 32) || '?';
    const quote = cleanText(r.pool?.quoteSymbol ?? '', 20);
    const key = `${tokenKey(r.chain, r.address)}:${r.pool?.address ?? 'none'}`;
    if (shownChart === key) return;
    disposeChart();
    shownChart = key;
    const head = el('div', 'wapp-mt__chart-head');
    const title = el('strong', 'wapp-mt__chart-title', `${symbol}${quote ? ` / ${quote}` : ''} · ${CHAINS[r.chain].name}`);
    const open = el('a', 'wapp__btn wapp__btn--ghost', 'Open token page');
    open.href = tokenHref(r);
    head.append(title, open);
    const plan = chartPlan(r);
    if (plan.kind === 'none') {
      chartHost.replaceChildren(head, el('p', 'wapp__fine', plan.why));
      return;
    }
    const pool = plan.pool;
    // A market the index does not follow yet is added to it (once), so its chart and trades can be read from the chain from then on.
    trackMarket({ chain: r.chain, pool, address: r.address });
    const plot = el('div', 'wapp-mt__chart-frame');
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', `${symbol} price chart`);
    const trades = el('div', 'wapp-mt__trades');
    chartHost.replaceChildren(head, plot, trades);
    tvChart = mountTvChart(plot, { chain: r.chain, pool, symbol, ...(quote ? { quoteSymbol: quote } : {}), priceHint: r.priceUsd, interval: '15', toolbar: true, fallbackUrl: embedUrl({ network: GECKO_NETWORK[r.chain], pool }), title: `${symbol} price chart` });
    tradesTable = mountTrades(trades, { chain: r.chain, pool, symbol, ...(quote ? { quoteSymbol: quote } : {}) });
  }

  /** A row was chosen: it is marked in the list and its chart is drawn. The chart sits under the list, so it is scrolled to. */
  function choose(r: LaunchView, scroll = true): void {
    chosen = r;
    chosenKey = tokenKey(r.chain, r.address);
    renderList();
    showChosen();
    if (scroll) chartHost.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  const statsHost = el('div', 'wapp-lb__stats');
  /** Phones: the launched tokens rising most today, as cards to swipe through (after the owner's reference). */
  const topHost = el('section', 'wapp-lb__top');
  topHost.setAttribute('aria-label', 'Top today');
  topHost.hidden = true;
  const openRow = (r: LaunchView): void => {
    if (window.matchMedia('(max-width: 720px)').matches) location.hash = `#/swings/${r.chain}/${r.chain === 'solana' ? r.address : r.address.toLowerCase()}`;
    else choose(r);
  };
  function drawTop(): void {
    topHost.replaceChildren();
    const list = (data?.launches ?? [])
      .filter((r) => r.priceUsd !== null && r.change24h !== null && r.change24h > 0 && !(r.pool && r.pool.quoteMajor === false))
      .sort((a, b) => (b.change24h ?? 0) - (a.change24h ?? 0))
      .slice(0, 8);
    topHost.hidden = list.length === 0;
    if (list.length === 0) return;
    topHost.append(el('h3', 'wapp-lb__toptitle', 'Top today'));
    const row = el('div', 'wapp-lb__topcards');
    for (const r of list) {
      const card = el('button', 'wapp-lb__topcard');
      card.type = 'button';
      const pic = el('span', 'wapp-lb__toppic');
      pic.append(logo(r));
      const head = el('span', 'wapp-lb__tophead');
      head.append(pic, el('strong', '', cleanText(r.symbol, 16) || '?'));
      card.append(head, el('span', 'wapp-lb__topchg', `+${formatChange(r.change24h).replace(/^\+/, '')}`), el('small', '', formatPrice(r.priceUsd)));
      card.setAttribute('aria-label', `${cleanText(r.symbol, 16)}, up ${formatChange(r.change24h)} today`);
      card.addEventListener('click', () => openRow(r));
      row.append(card);
    }
    topHost.append(row);
  }
  const statusHost = el('div');
  const footHost = el('div');
  let sortSelect: HTMLSelectElement | null = null;

  function renderList(): void {
    listHost.textContent = '';
    // A sort chosen from a column header shows in the sort menu too.
    if (sortSelect) {
      const cur = sort ?? defaultSort(filter.tab);
      sortSelect.value = `${cur.key}:${cur.dir}`;
    }
    if (!data) {
      listHost.append(failed ? empty('Launch Box could not be loaded', 'Check your connection and try again in a moment.', false) : window.matchMedia('(max-width: 720px)').matches ? listSkeleton(8, 'Loading Launch Box…') : loadingBlock('Loading Launch Box…', 72, true));
      return;
    }
    if (data.setup !== 'ok') {
      listHost.append(empty('Launch Box is being set up', data.setup === 'no-table' ? 'The list of Aretia-launched tokens has not been switched on yet. It will appear here as soon as it is.' : 'The list of Aretia-launched tokens is not connected yet. It will appear here as soon as it is.', false));
      return;
    }
    if (data.launches.length === 0) {
      listHost.append(empty('No tokens launched yet', 'Every token created with Aretia Launch, on Solana, BNB Chain, Ethereum and Polygon, is listed here. Be the first.', true));
      return;
    }
    const rows = viewLaunches(data.launches, filter, sort);
    if (rows.length === 0) {
      listHost.append(empty('Nothing matches', filter.query ? 'No token matches that search with the filters on.' : filter.tab === 'curve' ? 'No launched token is on an Aretia Curve right now.' : filter.tab === 'pool' ? 'No launched token has a trading pool yet.' : 'No token on that network yet.', false));
      return;
    }
    drawTop();
    verified ??= verifiedChecker();
    listHost.append(
      launchTable(rows, {
        sort: sort ?? defaultSort(filter.tab),
        onSort: (key) => {
          const cur = sort ?? defaultSort(filter.tab);
          sort = { key, dir: cur.key === key ? (cur.dir === 'desc' ? 'asc' : 'desc') : 'desc' };
          renderList();
        },
        // Phones: a token opens its full page in Markets (chart, Sell and Buy), as a token does there; wider screens draw its chart beside the list.
        open: (r) => (window.matchMedia('(max-width: 720px)').matches ? void (location.hash = `#/swings/${r.chain}/${r.chain === 'solana' ? r.address : r.address.toLowerCase()}`) : choose(r)),
        selectedKey: chosenKey,
        isVerified: verified,
        meta: (r) => metas.get(`${r.chain}:${r.address}`),
        creatorName: (a) => names.get(nameKey(a)) ?? null,
        now: Date.now(),
      }),
    );
  }

  const creatorHost = el('div', 'wapp-lb__creatorhost');
  /** Creators' @usernames (api/_profiles.ts "creators"), asked once per address. Ethereum-style keys are lower case. */
  const names = new Map<string, string>();
  const askedNames = new Set<string>();
  const nameKey = (a: string): string => (a.startsWith('0x') ? a.toLowerCase() : a);
  /** The page's creator: the @username from the address (if the page is at @name), and that person's wallets. */
  let creatorName: string | null = null;
  const profilePost = async <T>(payload: unknown): Promise<T | null> => {
    try {
      const res = await fetch('/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  };
  async function askNames(): Promise<void> {
    if (data?.setup !== 'ok') return;
    const want = [...new Set(data.launches.map((r) => r.creator).filter((c): c is string => !!c).map(nameKey))].filter((a) => !askedNames.has(a)).slice(0, 100);
    if (want.length === 0) return;
    want.forEach((a) => askedNames.add(a));
    const out = await profilePost<{ names: Record<string, string> }>({ op: 'creators', addresses: want });
    if (!out?.names || Object.keys(out.names).length === 0) return;
    for (const [a, n] of Object.entries(out.names)) names.set(nameKey(a), n);
    renderList();
    drawCreator();
  }
  /** The connected wallets, so "My tokens" can open the person's own creator page. */
  const myWallets = (): string[] => {
    const out: string[] = [];
    const sol = (window as unknown as { AretiaWallet?: { getState(): { account: { address: string } | null } } }).AretiaWallet?.getState().account?.address;
    if (sol) out.push(sol);
    const evm = document.querySelector<HTMLElement>('[data-wapp]')?.dataset.evmAccount;
    if (evm) out.push(evm);
    return out;
  };
  /** A creator's page: who launched these, their figures, and a link to share that counts traders they bring as their referrals. */
  function drawCreator(): void {
    creatorHost.textContent = '';
    const list = filter.creators;
    if (!list) {
      const mine = data?.setup === 'ok' ? myWallets().find((w) => data!.launches.some((r) => sameCreator(r.creator, w))) : undefined;
      if (mine) {
        const a = el('a', 'wapp__btn wapp__btn--ghost wapp-lb__mine', 'My tokens and creator page');
        const n = names.get(nameKey(mine));
        a.href = `#/launchbox/creator/${n ? `@${n}` : encodeURIComponent(mine)}`;
        creatorHost.append(a);
      }
      return;
    }
    const card = el('section', 'wapp-lb__creator');
    const c = list[0];
    if (!c) {
      card.append(el('h2', 'wapp-lb__headline', creatorName ? `@${creatorName}` : 'Creator'), el('p', 'wapp-lb__fine', 'No tokens launched with Aretia by this creator yet.'));
      creatorHost.append(card);
      return;
    }
    const st = data?.setup === 'ok' ? creatorStats(data.launches, list) : null;
    const isMe = myWallets().some((w) => list.some((x) => sameCreator(w, x)));
    const uname = creatorName ?? names.get(nameKey(c)) ?? null;
    const top = el('div', 'wapp-lb__creator-top');
    const back = el('a', 'wapp-lb__creator-back', '← All tokens');
    back.href = '#/launchbox';
    top.append(back, el('span', 'wapp__eyebrow', isMe ? 'Your creator page' : 'Creator'), el('h2', 'wapp-lb__headline', uname ? `@${uname}` : `${c.slice(0, 6)}…${c.slice(-4)}`));
    const figures = el('div', 'wapp-lb__creator-stats');
    const fig = (label: string, value: string): void => {
      const b = el('div', 'wapp-lb__stat');
      b.append(el('small', '', label), el('strong', '', value));
      figures.append(b);
    };
    fig('Tokens launched', st ? String(st.tokens) : '–');
    fig('Volume (24H)', st?.volumeUsd == null ? '–' : compactUsd(st.volumeUsd));
    fig('Liquidity', st?.liquidityUsd == null ? '–' : compactUsd(st.liquidityUsd));
    fig('Best today', st?.best ? `${st.best.symbol} ${formatChange(st.best.change24h)}` : '–');
    fig('Creating since', st?.first ? formatAge(Date.now() - st.first) : '–');
    const share = el('button', 'wapp__btn wapp__btn--primary', isMe ? 'Share my creator page' : 'Share this creator');
    share.type = 'button';
    const url = creatorPageUrl(c, uname);
    share.addEventListener('click', () => {
      const text = isMe ? 'My tokens on Aretia, with live charts and figures.' : 'Tokens by this creator on Aretia.';
      if (typeof navigator.share === 'function') void navigator.share({ title: 'Aretia creator', text, url }).catch(() => undefined);
      else void navigator.clipboard?.writeText(url).then(() => (share.textContent = 'Link copied'));
    });
    card.append(top, figures, share);
    if (isMe) card.append(el('p', 'wapp-lb__fine', 'Your link carries your address as the referral: people who join and trade through it count toward your Invite earnings, as set out on the Invite page.'));
    creatorHost.append(card);
  }
  /** Reads a creator page from the address: #/launchbox/creator/@name or #/launchbox/creator/<wallet>. */
  function creatorFromHash(): { name: string } | { wallet: string } | undefined {
    const m = /^#\/launchbox\/creator\/([^/?#]+)/.exec(appHash());
    if (!m) return undefined;
    const v = decodeURIComponent(m[1]!);
    if (/^@[a-z0-9_]{3,20}$/i.test(v)) return { name: v.slice(1).toLowerCase() };
    return /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(v) ? { wallet: v } : undefined;
  }
  let creatorRoute = '';

  function render(): void {
    root!.textContent = '';
    const head = el('div', 'wapp-lb__hero');
    const title = el('div', 'wapp-lb__titles');
    title.append(el('h2', 'wapp-lb__headline', 'Tokens launched with Aretia'), el('p', 'wapp-lb__sub', 'Every token created with Aretia Launch, on every network. Pick one to see its chart, or trade it in a click.'));
    head.append(title, statsHost);
    // The list on one side, the chart of the chosen token on the other (stacked on a narrow screen).
    const split = el('div', 'wapp-lb__split');
    split.append(listHost, chartHost);
    root!.append(head, creatorHost, topHost, controls(), statusHost, split, footHost);
    drawCreator();
    // The chart node was taken out of the page with the rest; it is drawn again for the same token.
    shownChart = null;
    disposeChart();
    showChosen();
    refreshData();
  }

  /** With nothing chosen yet, the first token that has a pool is shown, so the pane is not empty. A choice already made stays. */
  function pickDefault(): void {
    if (chosen || !data || data.setup !== 'ok') return;
    const first = viewLaunches(data.launches, filter, sort).find((r) => r.pool) ?? null;
    if (first) choose(first, false);
  }

  /** Everything that comes from the server: the count, the notes, the list and the time it was made. The controls are left alone. */
  function refreshData(): void {
    statsHost.textContent = '';
    statsHost.hidden = data?.setup !== 'ok';
    if (data?.setup === 'ok') {
      const st = launchStats(data.launches);
      for (const [label, value] of [['Tokens launched', String(st.tokens)], ['Volume (24H)', st.volumeUsd === null ? '–' : compactUsd(st.volumeUsd)], ['Liquidity', st.liquidityUsd === null ? '–' : compactUsd(st.liquidityUsd)]] as const) {
        const box = el('div', 'wapp-lb__stat');
        box.append(el('small', '', label), el('strong', '', value));
        statsHost.append(box);
      }
    }
    statusHost.replaceChildren(...[status()].filter((n): n is HTMLElement => n !== null));
    drawCreator();
    pickDefault();
    renderList();
    footHost.textContent = '';
    if (data?.setup === 'ok') {
      // The time the server made the list, not when this page fetched it: a cached or stale answer must not read as fresh.
      footHost.append(el('p', 'wapp-lb__foot', `Updated ${ago(data.generatedAt, Date.now())}. Not advice: a listing here does not mean a token is safe, and anyone can create one.`));
    }
  }

  return {
    onShow() {
      const c = creatorFromHash();
      const key = c ? ('name' in c ? `@${c.name}` : c.wallet) : '';
      if (key !== creatorRoute) {
        creatorRoute = key;
        chosen = null;
        creatorName = c && 'name' in c ? c.name : null;
        filter.creators = c ? ('wallet' in c ? [c.wallet] : []) : undefined;
        // A page at @name: that person's wallets, then the list and figures again.
        if (c && 'name' in c) {
          void profilePost<{ wallets: string[] }>({ op: 'creators', username: c.name }).then((r) => {
            if (creatorRoute !== key) return;
            filter.creators = r?.wallets ?? [];
            renderList();
            drawCreator();
          });
        }
      }
      render();
      void load();
      if (timer === null) {
        timer = window.setInterval(() => {
          if (!document.hidden && appHash().replace(/^#\/?/, '').split('/')[0] === 'launchbox') void load();
        }, REFRESH_MS);
      }
    },
  };
}
