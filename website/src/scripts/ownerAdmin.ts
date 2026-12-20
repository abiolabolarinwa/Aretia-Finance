/**
 * The owner's private admin page. Signing in is the site's ordinary wallet sign-in (a free signed message); the numbers come from
 * /api/swings-admin, which answers only when the signed-in address is in the server's ADMIN_WALLETS list. Hiding anything here would
 * protect nothing: the server decides. See docs/admin-page.md.
 */
import { profilesSection } from './ownerAdminProfiles';
import { checksSection } from './ownerAdminChecks';
import { moveSection } from './ownerAdminMoney';
import { readRelayFees, RELAY_CLAIM_URL, RELAY_DASHBOARD_URL, RELAY_FEE_WALLET } from './ownerAdminRelay';
import { setupPullToRefresh } from './ownerAdminPull';
import { AccountClient, type Session, type Signer } from '../swings/account/client';
import { deeplinkWallet, deeplinksReady } from './walletDeeplink';
import type { DeeplinkWallet } from './walletDeeplinkCore';

interface Tally { key: string; n: number }
type Section<T> = ({ status: 'ok' } & T) | { status: 'not-set-up' | 'error'; note: string };
interface Holding { chain: string; asset: string; amount: number | null; usd: number | null }
interface Stats {
  generatedAt: string;
  days: number;
  counters: Section<{ visits: number; visitsByDay: Tally[]; countries: Tally[]; wallets: Tally[]; chains: Tally[]; coins: Tally[]; issues: Tally[]; speed?: Tally[] }>;
  saved: Section<{ traders: number; byFamily: Tally[]; coins: Tally[]; failed: number; confirmed: number }>;
  events: Section<{ swaps: Tally[]; problems: Tally[] }>;
  launch: Section<{ tokensCreated: number }>;
  revenue: {
    income: Section<{ totalUsd: number; lines: { wallet: string; chain: string; stream: string; amount: string; usd: number | null; note?: string }[]; notes: string[] }>;
    heldNow: Section<{ heldUsd: number; holdings: Holding[] }>;
    perps?: Section<{ address: string; earnedUsd: number; unclaimedUsd: number; claimedUsd: number }>;
    creationFeesEstimate: Section<{ usd: number | null; lines: { chain: string; tokens: number; feeEach: string; usd: number | null }[] }>;
  };
  limits: string[];
}

const root = document.getElementById('owner-admin');
const usd = (n: number | null): string => (n === null ? 'n/a' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const num = (n: number): string => n.toLocaleString('en-US');
const shortAddr = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const PERIODS = [7, 30, 90] as const;
const PERIOD_KEY = 'aretia-owner-days';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function card(title: string, note?: string, wide = false): HTMLElement {
  const c = el('section', undefined, wide ? 'oa-card oa-card--wide' : 'oa-card');
  c.append(el('h2', title));
  if (note) c.append(el('p', note, 'oa-note'));
  return c;
}

function table(head: string[], rows: string[][], empty = 'Nothing recorded yet.', monoFirst = false): HTMLElement {
  if (rows.length === 0) return el('p', empty, 'oa-empty');
  const t = el('table');
  const h = el('tr');
  head.forEach((x, i) => h.append(el('th', x, i > 0 ? 'r' : '')));
  t.append(h);
  for (const r of rows) {
    const tr = el('tr');
    r.forEach((x, i) => tr.append(el('td', x, i > 0 ? 'r' : monoFirst ? 'm' : '')));
    t.append(tr);
  }
  return t;
}

/** A ranked list with a bar behind each count, in place of a two-column table. */
function barList(rows: Tally[], empty = 'Nothing recorded yet.', limit = 12): HTMLElement {
  if (rows.length === 0) return el('p', empty, 'oa-empty');
  const shown = rows.slice(0, limit);
  const max = Math.max(1, ...shown.map((r) => r.n));
  const ul = el('ul', undefined, 'oa-list');
  for (const r of shown) {
    const li = el('li');
    const track = el('span', undefined, 't');
    const fill = el('i');
    fill.style.width = `${Math.max(2, (r.n / max) * 100)}%`;
    track.append(fill);
    const label = el('span', r.key, 'l');
    label.title = r.key;
    li.append(label, track, el('span', num(r.n), 'n'));
    ul.append(li);
  }
  if (rows.length > shown.length) ul.after(el('p', `and ${rows.length - shown.length} more`, 'oa-note'));
  return ul;
}

/** Visits per day as columns; hovering one names the day and the count. */
function dayChart(rows: Tally[]): HTMLElement {
  const wrap = el('div');
  if (rows.length === 0) return el('p', 'No visits recorded yet.', 'oa-empty');
  const max = Math.max(1, ...rows.map((r) => r.n));
  const bars = el('div', undefined, 'oa-days');
  bars.setAttribute('role', 'img');
  bars.setAttribute('aria-label', `Visits per day, from ${rows[0]!.key} to ${rows[rows.length - 1]!.key}, highest ${num(max)}`);
  for (const r of rows) {
    const b = el('span');
    b.style.height = `${Math.max(2, (r.n / max) * 100)}%`;
    b.title = `${r.key}: ${num(r.n)}`;
    bars.append(b);
  }
  const axis = el('div', undefined, 'oa-days-axis');
  axis.append(el('span', rows[0]!.key), el('span', rows[rows.length - 1]!.key));
  wrap.append(bars, axis);
  return wrap;
}

const flag = (text: string, off = false): HTMLElement => el('p', text, off ? 'oa-flag oa-flag--off' : 'oa-flag');

/** Draws a section that is on, or a plain sentence saying why it is not. */
function withSection<T>(parent: HTMLElement, s: Section<T>, draw: (ok: T) => void): void {
  if (s.status === 'ok') draw(s);
  else parent.append(flag(s.status === 'not-set-up' ? `Not set up. ${s.note}` : `Could not be read. ${s.note}`, s.status === 'not-set-up'));
}

function kpi(label: string, value: string | null, sub?: string): HTMLElement {
  const k = el('div', undefined, 'oa-kpi');
  k.append(el('p', label, 'oa-kpi-label'), el('p', value ?? 'Not available', value === null ? 'oa-kpi-value is-off' : 'oa-kpi-value'));
  if (sub) k.append(el('p', sub, 'oa-kpi-sub'));
  return k;
}

/** One revenue source for the breakdown: a name, where it comes from, and its dollars (null when unpriced). */
export interface Source { name: string; where: string; usd: number | null; detail: string; allTime?: boolean }

/** Every revenue source on the page, biggest first: each income line, then the perps builder fees. */
export function revenueSources(stats: Pick<Stats, 'revenue'>): Source[] {
  const out: Source[] = [];
  const inc = stats.revenue.income;
  if (inc.status === 'ok') for (const l of inc.lines) out.push({ name: l.stream.replace(/\s*\(last .*\)$/, ''), where: l.chain, usd: l.usd, detail: l.amount });
  const p = stats.revenue.perps;
  if (p?.status === 'ok') out.push({ name: 'Perps builder fees (0.08%)', where: 'Hyperliquid', usd: p.earnedUsd, detail: `${usd(p.unclaimedUsd)} waiting to be claimed`, allTime: true });
  return out.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
}

/** The big total at the top, and the list of where it came from with each source's share. */
function revenueHero(stats: Stats): HTMLElement {
  const sources = revenueSources(stats);
  const total = sources.reduce((t, x) => t + (x.usd ?? 0), 0);
  const known = stats.revenue.income.status === 'ok' || stats.revenue.perps?.status === 'ok';
  const hero = el('section', undefined, 'oa-hero');
  hero.append(el('p', 'Total revenue', 'oa-hero-label'), el('p', known ? usd(total) : 'Not available', 'oa-hero-value'));
  hero.append(el('p', sources.some((x) => x.allTime) ? `Fees received in the last ${stats.days} days, plus perps builder fees since the start. Before gas.` : `Fees received in the last ${stats.days} days. Before gas.`, 'oa-hero-sub'));
  const list = el('ul', undefined, 'oa-sources');
  for (const x of sources) {
    const li = el('li');
    const share = total > 0 && x.usd !== null ? (x.usd / total) * 100 : 0;
    const head = el('div', undefined, 'oa-src-head');
    const name = el('span', undefined, 'oa-src-name');
    name.append(el('strong', x.name), el('span', x.allTime ? `${x.where} · all time` : x.where, 'oa-src-where'));
    head.append(name, el('span', usd(x.usd), 'oa-src-usd'));
    const track = el('span', undefined, 'oa-src-bar');
    const fill = el('i');
    fill.style.width = `${share}%`;
    track.append(fill);
    li.append(head, track, el('span', `${x.detail}${x.usd !== null && total > 0 ? ` · ${share.toFixed(share < 10 ? 1 : 0)}%` : ''}`, 'oa-src-detail'));
    list.append(li);
  }
  if (sources.length) hero.append(el('h3', 'Where it came from', 'oa-hero-h'), list);
  else hero.append(el('p', 'No revenue sources could be read for this period.', 'oa-hero-sub'));
  return hero;
}

function section(id: string, title: string): { box: HTMLElement; grid: HTMLElement } {
  const box = el('section', undefined, 'oa-section');
  box.id = id;
  box.append(el('h2', title, 'oa-section-title'));
  const grid = el('div', undefined, 'oa-grid');
  box.append(grid);
  return { box, grid };
}

interface Controls {
  days: number;
  onDays(d: number): void;
  onRefresh(): void;
  onSignOut(): void;
  /** The owner's current session token, for the actions that move revenue. */
  token(): string;
}

/** A section of the page shown on its own, chosen from the menu. */
export interface Panel {
  id: string;
  label: string;
  el: HTMLElement;
  /** A small count beside the menu entry (for example requests waiting). */
  badge?: () => number | null;
}

const TAB_KEY = 'aretia-owner-tab';
const tabFromHash = (): string | null => {
  const h = location.hash.replace(/^#/, '');
  return /^[a-z-]+$/.test(h) ? h : null;
};

/**
 * The page as one menu and one section at a time: a menu on the left (a scrolling row of tabs on a phone) and the chosen section beside it.
 * The section is in the address (#traffic), so the browser's back button and a bookmark work, and the last one is remembered.
 */
function shell(panels: Panel[]): HTMLElement {
  const wrap = el('div', undefined, 'oa-shell');
  const menu = el('nav', undefined, 'oa-menu');
  menu.setAttribute('aria-label', 'Owner sections');
  const main = el('div', undefined, 'oa-main');
  const buttons = new Map<string, HTMLButtonElement>();
  const show = (id: string, focus = false): void => {
    const pick = panels.find((p) => p.id === id) ?? panels[0]!;
    for (const p of panels) p.el.hidden = p !== pick;
    for (const [pid, b] of buttons) {
      b.setAttribute('aria-current', String(pid === pick.id));
      if (pid === pick.id) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    try {
      localStorage.setItem(TAB_KEY, pick.id);
    } catch {
      // remembered for this visit only
    }
    if (focus) main.focus({ preventScroll: true });
  };
  for (const p of panels) {
    const b = el('button', undefined, 'oa-menu-item');
    b.type = 'button';
    b.append(el('span', p.label));
    const n = p.badge?.() ?? null;
    if (n) b.append(el('span', String(n), 'oa-menu-count'));
    b.addEventListener('click', () => {
      if (location.hash !== `#${p.id}`) history.pushState(null, '', `#${p.id}`);
      show(p.id, true);
    });
    buttons.set(p.id, b);
    menu.append(b);
    main.append(p.el);
  }
  main.tabIndex = -1;
  window.addEventListener('popstate', () => show(tabFromHash() ?? panels[0]!.id));
  let first: string | null = tabFromHash();
  if (!first) {
    try {
      first = localStorage.getItem(TAB_KEY);
    } catch {
      first = null;
    }
  }
  wrap.append(menu, main);
  show(first ?? panels[0]!.id);
  return wrap;
}

/** A shortcut card on the overview that opens another section. */
function shortcut(title: string, text: string, to: string): HTMLElement {
  const b = el('button', undefined, 'oa-shortcut');
  b.type = 'button';
  b.append(el('strong', title), el('span', text));
  b.addEventListener('click', () => {
    history.pushState(null, '', `#${to}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  return b;
}

function render(stats: Stats, ctl: Controls, extras: Panel[] = []): void {
  if (!root) return;
  root.replaceChildren();

  // Toolbar: period, refresh, sign out.
  const bar = el('div', undefined, 'oa-bar');
  const left = el('div', undefined, 'oa-bar-left');
  const seg = el('div', undefined, 'oa-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Period');
  for (const d of PERIODS) {
    const b = el('button', `${d} days`);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(d === stats.days));
    b.addEventListener('click', () => ctl.onDays(d));
    seg.append(b);
  }
  left.append(seg, el('span', `Updated ${new Date(stats.generatedAt).toLocaleString()}`, 'oa-updated'));
  const right = el('div', undefined, 'oa-bar-right');
  const refresh = el('button', 'Refresh', 'oa-btn');
  refresh.type = 'button';
  refresh.addEventListener('click', ctl.onRefresh);
  const out = el('button', 'Sign out', 'oa-btn');
  out.type = 'button';
  out.addEventListener('click', ctl.onSignOut);
  right.append(refresh, out);
  bar.append(left, right);

  // Fees held at Relay (buys of Solana tokens with another network's USDC): read from Relay itself, after the page is drawn.
  const relay = card('Waiting to be claimed (cross-network buys)', undefined, true);
  relay.append(el('p', 'Reading Relay…', 'oa-note'));
  const relayKpi = kpi('Relay Balance', '…', 'Claim at relay.link');
  void readRelayFees()
    .then((r) => {
      relay.replaceChildren(el('h2', 'Waiting to be claimed (cross-network buys)'), el('p', usd(r.totalUsd), 'oa-kpi-value'));
      relay.append(el('p', `Aretia's 0.58% on Solana tokens bought with USDC from another network. Relay keeps it for ${shortAddr(RELAY_FEE_WALLET)} until it is claimed; Relay takes the claim's gas out of the amount, so it is worth letting it grow.`, 'oa-note'));
      relay.append(table(['Chain · asset', 'Amount', 'USD'], r.lines.map((l) => [`${l.chain} · ${l.symbol}`, l.amount.toLocaleString('en-US', { maximumFractionDigits: 6 }), usd(l.usd)]), 'Nothing waiting.'));
      const links = el('p', undefined, 'oa-note');
      const a = (href: string, text: string): HTMLAnchorElement => {
        const x = el('a', text);
        x.href = href;
        x.target = '_blank';
        x.rel = 'noopener noreferrer';
        return x;
      };
      links.append(a(RELAY_CLAIM_URL, 'Claim with the fee wallet'), document.createTextNode(' · '), a(RELAY_DASHBOARD_URL, 'Relay dashboard'));
      relay.append(links);
      relayKpi.replaceWith(kpi('Relay Balance', usd(r.totalUsd), 'Claim at relay.link'));
    })
    .catch((e: unknown) => {
      relay.replaceChildren(el('h2', 'Waiting to be claimed (cross-network buys)'), flag(`Could not be read. ${e instanceof Error ? e.message : ''}`));
      relayKpi.replaceWith(kpi('Relay Balance', null, 'Relay could not be reached'));
    });

  // The headline numbers.
  const kpis = el('div', undefined, 'oa-kpis');
  kpis.append(
    kpi('Visits', stats.counters.status === 'ok' ? num(stats.counters.visits) : null, `Last ${stats.days} days`),
    kpi('Traders', stats.saved.status === 'ok' ? num(stats.saved.traders) : null, 'Saved histories: a floor'),
    kpi('Fee income', stats.revenue.income.status === 'ok' ? usd(stats.revenue.income.totalUsd) : null, `Before gas, last ${stats.days} days`),
    kpi('Perps fees', stats.revenue.perps?.status === 'ok' ? usd(stats.revenue.perps.earnedUsd) : null, 'Hyperliquid, all time'),
    kpi('Held at fee addresses', stats.revenue.heldNow.status === 'ok' ? usd(stats.revenue.heldNow.heldUsd) : null, 'Right now'),
    relayKpi,
    kpi('Tokens created', stats.launch.status === 'ok' ? num(stats.launch.tokensCreated) : null, 'Through Aretia Launch'),
  );

  // Traffic.
  const traffic = section('oa-traffic', 'Traffic');
  const visits = card('Visits by day', 'Browser sessions that loaded any page, from the anonymous counter. Self-reported.', true);
  withSection(visits, stats.counters, (c) => visits.append(dayChart(c.visitsByDay.slice(-Math.min(stats.days, 90)))));
  const countries = card('Country of visits', "From the host's geo header. XX means unknown.");
  withSection(countries, stats.counters, (c) => countries.append(barList(c.countries)));
  const wallets = card('Wallet types', 'The wallet app used for a swap that ended (confirmed or failed). Wallets only connected, not used, are not counted.');
  withSection(wallets, stats.counters, (c) => wallets.append(barList(c.wallets)));
  traffic.grid.append(visits, countries, wallets);

  // Trading.
  const trading = section('oa-trading', 'Trading');
  const traders = card('Traders', 'Distinct wallets that saved their swap history to their Aretia account. A floor, not the full number of traders.');
  withSection(traders, stats.saved, (s) => {
    traders.append(el('p', num(s.traders), 'oa-kpi-value'));
    traders.append(barList(s.byFamily));
    traders.append(el('p', `${num(s.confirmed)} confirmed and ${num(s.failed)} failed swaps in those histories.`, 'oa-note'));
  });
  const coins = card('Coins traded', 'Coins on either side of a confirmed swap, per network, from the anonymous counter.');
  withSection(coins, stats.counters, (c) => {
    coins.append(barList(c.coins));
    coins.append(el('h3', 'Network of confirmed swaps'));
    coins.append(barList(c.chains));
  });
  if (stats.saved.status === 'ok') {
    coins.append(el('h3', 'Same, from saved swap histories (signed-in wallets only)'));
    coins.append(barList(stats.saved.coins));
  }
  trading.grid.append(traders, coins);

  // Revenue.
  const revenue = section('oa-revenue', 'Revenue through Aretia fees');
  revenue.box.append(el('p', 'What the page can measure from free data. For income by chain and stream, run the private report on your computer (docs/revenue-report.md).', 'oa-note'));
  const income = card('Income received', undefined, true);
  withSection(income, stats.revenue.income, (i) => {
    income.append(el('p', usd(i.totalUsd), 'oa-kpi-value'));
    income.append(el('p', `Received at the Aretia fee wallets in the last ${stats.days} days (as far as the public nodes could be read), before gas.`, 'oa-note'));
    income.append(table(['Wallet · chain · stream', 'Amount', 'USD'], i.lines.map((l) => [`${l.wallet} · ${l.chain} · ${l.stream}`, l.amount, usd(l.usd)]), 'No income was found in this period.', true));
    for (const n of i.notes) income.append(flag(n));
  });
  const held = card('Held now');
  withSection(held, stats.revenue.heldNow, (h) => {
    held.append(el('p', usd(h.heldUsd), 'oa-kpi-value'));
    held.append(el('p', 'At the fee addresses now (not income for the period: before gas, after anything moved out).', 'oa-note'));
    held.append(table(['Chain · asset', 'Amount', 'USD'], h.holdings.map((x) => [`${x.chain} · ${x.asset}`, x.amount === null ? 'unreadable' : x.amount.toLocaleString('en-US', { maximumFractionDigits: 4 }), usd(x.usd)])));
  });
  const fees = card('Token creation fees, estimate');
  withSection(fees, stats.revenue.creationFeesEstimate, (e) => {
    fees.append(el('p', usd(e.usd), 'oa-kpi-value'));
    fees.append(el('p', 'Tokens created through Aretia in the window (from the Launch Box index) times the flat fee. An estimate, not a measured receipt.', 'oa-note'));
    fees.append(table(['Chain', 'Tokens', 'Fee each', 'USD'], e.lines.map((l) => [l.chain, num(l.tokens), l.feeEach, usd(l.usd)])));
  });
  const perps = card('Perps builder fees (Hyperliquid)');
  withSection(perps, stats.revenue.perps ?? { status: 'not-set-up', note: 'Not reported by this server yet.' }, (p) => {
    perps.append(el('p', usd(p.earnedUsd), 'oa-kpi-value'));
    perps.append(el('p', `Earned since the start (all time) from the 0.08% builder fee on perps trades, paid in USDC to ${p.address.slice(0, 6)}…${p.address.slice(-4)} inside Hyperliquid.`, 'oa-note'));
    perps.append(table(['', 'USD'], [['Waiting to be claimed in Hyperliquid', usd(p.unclaimedUsd)], ['Already claimed', usd(p.claimedUsd)]]));
  });
  revenue.grid.append(income, held, perps, fees);
  if (stats.revenue.heldNow.status === 'ok') revenue.grid.prepend(moveSection(stats.revenue.heldNow.holdings, ctl.token, () => setTimeout(ctl.onRefresh, 4000)));
  revenue.box.insertBefore(revenueHero(stats), revenue.box.children[1] ?? null);
  // Relay Balance (owner 2026-12-19): its own part of Revenue, right under the total, since this money is not at the fee wallets.
  const relayGrid = el('div', undefined, 'oa-grid');
  relayGrid.append(relay);
  revenue.box.insertBefore(relayGrid, revenue.box.children[2] ?? null);
  revenue.box.insertBefore(el('h3', 'Relay Balance', 'oa-section-title'), relayGrid);

  // Swap speed: press to confirmed, by network. "whole" is the full time; "app" is the part outside the wallet (what Aretia can cut).
  const speedBox = section('oa-speed', 'Swap speed');
  const speed = card('Press to confirmed, by network', '"whole" is the full time; "app" leaves out the time in the wallet. Target: under 5 seconds.');
  withSection(speed, stats.counters, (c) => speed.append(barList(c.speed ?? [], 'No timed swaps yet.')));
  speedBox.grid.append(speed);

  // Issues.
  const issues = section('oa-issues', 'Issues users are hitting');
  const hits = card('Failed swaps and script errors', 'By category (never the message).');
  withSection(hits, stats.counters, (c) => hits.append(barList(c.issues, 'No issues recorded.')));
  const problems = card('From swap analytics', 'Failed quotes and swaps. Only when analytics is switched on.');
  withSection(problems, stats.events, (e) => problems.append(barList(e.problems, 'No problems recorded.')));
  issues.grid.append(hits, problems);

  const limits = el('details', undefined, 'oa-limits');
  limits.append(el('summary', 'What these numbers are not'));
  const ul = el('ul');
  for (const l of stats.limits) ul.append(el('li', l));
  limits.append(ul);

  // Overview: the headline numbers, shortcuts to the owner's actions, and what the numbers are not.
  const overview = section('oa-overview', 'Overview');
  const actions = el('div', undefined, 'oa-shortcuts');
  actions.append(
    shortcut('Give an Aretia check', 'Put the lemon-green check beside a token you have verified.', 'checks'),
    shortcut('Review token profiles', 'Approve or remove profiles creators sent in.', 'profiles'),
    shortcut('See where users get stuck', 'Failed swaps and errors, by kind.', 'issues'),
  );
  overview.box.replaceChildren(el('h2', 'Overview', 'oa-section-title'), revenueHero(stats), kpis, el('h3', 'Things to do'), actions, limits);

  const panels: Panel[] = [
    { id: 'overview', label: 'Overview', el: overview.box },
    { id: 'traffic', label: 'Traffic', el: traffic.box },
    { id: 'trading', label: 'Trading', el: trading.box },
    { id: 'revenue', label: 'Revenue', el: revenue.box },
    { id: 'issues', label: 'Issues', el: issues.box },
    ...extras,
  ];
  root.append(bar, shell(panels));
}

/** Grey placeholders while the numbers load, so the page does not jump when they arrive. */
function skeleton(): void {
  if (!root) return;
  root.replaceChildren();
  const k = el('div', undefined, 'oa-kpis');
  for (let i = 0; i < 5; i++) k.append(el('div', undefined, 'oa-skel'));
  root.append(k);
}

interface Eth { request(a: { method: string; params?: unknown[] }): Promise<unknown> }
interface Sol { connect(): Promise<{ publicKey: { toString(): string } }>; signMessage(m: Uint8Array, display?: string): Promise<{ signature: Uint8Array }> }

async function evmSigner(): Promise<Signer> {
  const eth = (window as unknown as { ethereum?: Eth }).ethereum;
  if (!eth) throw new Error('No Ethereum-style wallet was found in this browser.');
  const [address] = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
  if (!address) throw new Error('No account was shared.');
  const hex = (m: string): string => '0x' + [...new TextEncoder().encode(m)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { family: 'evm', address, sign: async (m) => (await eth.request({ method: 'personal_sign', params: [hex(m), address] })) as string };
}

async function solanaSigner(): Promise<Signer> {
  const w = window as unknown as { phantom?: { solana?: Sol }; solana?: Sol };
  const sol = w.phantom?.solana ?? w.solana;
  if (!sol) throw new Error('No Solana wallet was found in this browser.');
  const address = (await sol.connect()).publicKey.toString();
  return { family: 'solana', address, sign: async (m) => btoa(String.fromCharCode(...(await sol.signMessage(new TextEncoder().encode(m), 'utf8')).signature)) };
}

/** Inside the Aretia Admin app (no wallet in the page): sign in by handing over to the Phantom or Solflare app and back. */
async function deeplinkSigner(w: DeeplinkWallet): Promise<Signer> {
  const wallet = deeplinkWallet(w);
  const { accounts } = await wallet.features['standard:connect'].connect();
  const acct = accounts[0];
  if (!acct) throw new Error('No account was shared.');
  return {
    family: 'solana',
    address: acct.address,
    sign: async (m) => {
      const [out] = await wallet.features['solana:signMessage'].signMessage({ account: acct, message: new TextEncoder().encode(m) });
      return btoa(String.fromCharCode(...out!.signature));
    },
  };
}

function readDays(): number {
  try {
    const d = Number(localStorage.getItem(PERIOD_KEY));
    return (PERIODS as readonly number[]).includes(d) ? d : 30;
  } catch {
    return 30;
  }
}

function init(): void {
  const status = document.getElementById('owner-admin-status');
  const buttons = document.getElementById('owner-admin-buttons');
  const signin = document.getElementById('owner-admin-signin');
  const who = document.getElementById('owner-admin-who');
  if (!root || !status || !buttons || !signin || !who) return;
  const account = new AccountClient(localStorage);
  let days = readDays();
  let current: { signer: Signer; session: Session } | null = null;
  const say = (m: string, bad = false): void => {
    status.textContent = m;
    status.classList.toggle('is-bad', bad);
  };
  const setBusy = (busy: boolean): void => buttons.querySelectorAll('button').forEach((b) => (b.disabled = busy));

  function showSignedOut(): void {
    current = null;
    root!.replaceChildren();
    who!.hidden = true;
    signin!.hidden = false;
  }

  async function load(): Promise<void> {
    if (!current) return;
    const { session, signer } = current;
    say('Loading…');
    skeleton();
    try {
      const res = await fetch('/api/swings-admin', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${session.token}` }, body: JSON.stringify({ days }) });
      if (!res.ok) {
        showSignedOut();
        say('This wallet is not allowed to see this page, or the sign-in has ended. Sign in with the owner wallet.', true);
        return;
      }
      const stats = (await res.json()) as Stats;
      say('');
      signin!.hidden = true;
      who!.hidden = false;
      who!.replaceChildren(el('span', shortAddr(signer.address), 'oa-chip'), el('span', signer.family === 'evm' ? 'Ethereum-style wallet' : 'Solana wallet'));
      render(stats, {
        days,
        onDays: (d) => {
          days = d;
          try {
            localStorage.setItem(PERIOD_KEY, String(d));
          } catch {
            // The choice lasts until the page is closed.
          }
          void load();
        },
        onRefresh: () => void load(),
        token: () => session.token,
        onSignOut: () => {
          account.signOut(signer.family, signer.address);
          showSignedOut();
          say('Signed out on this device.');
        },
      }, [
        { id: 'checks', label: 'Aretia check', el: checksSection(session.token) },
        { id: 'profiles', label: 'Token profiles', el: profilesSection(session.token) },
      ]);
    } catch {
      showSignedOut();
      say('The numbers could not be loaded. Check your connection and sign in again.', true);
    }
  }

  async function go(make: () => Promise<Signer>): Promise<void> {
    setBusy(true);
    try {
      const signer = await make();
      const session = account.session(signer.family, signer.address) ?? (await account.signIn(signer));
      current = { signer, session };
      await load();
    } catch (e) {
      say(e instanceof Error && /reject|declin|denied/i.test(e.message) ? 'The sign-in was declined.' : e instanceof Error ? e.message : 'Sign-in failed.', true);
    }
    setBusy(false);
  }

  const inApp = deeplinksReady();
  const choices: (readonly [string, () => Promise<Signer>, boolean])[] = inApp
    ? [['Sign in with Phantom', () => deeplinkSigner('phantom'), true], ['Sign in with Solflare', () => deeplinkSigner('solflare'), false]]
    : [['Sign in with an Ethereum-style wallet', evmSigner, true], ['Sign in with a Solana wallet', solanaSigner, false]];
  for (const [label, make, primary] of choices) {
    const b = el('button', label, primary ? 'oa-btn oa-btn--primary' : 'oa-btn');
    b.type = 'button';
    b.addEventListener('click', () => void go(make));
    buttons.append(b);
  }
  // Fresh numbers when the page (or the Admin app) comes back to the front, and every five minutes while it is open.
  let lastLoad = Date.now();
  const refresh = (): void => {
    if (current && document.visibilityState === 'visible' && Date.now() - lastLoad > 60_000) {
      lastLoad = Date.now();
      void load();
    }
  };
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 5 * 60_000);
  // In the app, open straight onto the numbers when this phone is still signed in (no trip to the wallet).
  if (inApp) {
    for (const w of ['phantom', 'solflare'] as const) {
      const addr = deeplinkWallet(w).accounts[0]?.address;
      if (addr && account.session('solana', addr)) {
        void go(() => deeplinkSigner(w));
        break;
      }
    }
  }
}

init();
setupPullToRefresh();
