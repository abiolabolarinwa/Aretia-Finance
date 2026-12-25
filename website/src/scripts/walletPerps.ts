/**
 * Perps (phase 1, read only): Hyperliquid's perpetual markets in Aretia's own screens. A list of every market (price, 24h change, funding,
 * volume, open interest, maximum leverage) kept live from Hyperliquid's WebSocket, and a market page with the chart, the numbers and the
 * order book. Nothing here signs or sends: trading arrives in a later phase behind its own switch. Drawn with DOM calls only.
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { pnlAt } from '../swings/perps/hyperliquid.js';
import { createHlClient, createHlStream, fundingView, sortMarkets, type HlClient, type HlStream, type MarketSort, type PerpBook, type PerpMarket, type PerpTrade } from '../swings/perps/hyperliquid.js';
import { createPerpDatafeed, warmPerpCandles } from '../swings/perps/datafeed.js';
import { listSkeleton } from '../lib/loader';
import { accountView, positionRow } from './walletPerpsAccount';
import { perpsTestnet, tradingMode } from './walletPerpsFlag';
import { evmProvider } from './walletEvmEvent';
import { createHlAccountClient } from '../swings/perps/hyperliquid.js';
import { coinPic } from './walletPerpsPic';
import { deskTable, isDeskPerps } from './walletPerpsDesk';

import { addHold, openQuickLook, PEEK_ICONS, type QuickLookItem } from './walletPeek';
import { appHash } from './walletRoute';

export { PERPS_LAB_KEY, perpsListed } from './walletPerpsFlag';

/** Each market's last order book seen in this visit, drawn at once when the market is opened again. */
const keptBooks = new Map<string, { at: number; book: PerpBook }>();
/** Each market's last trades seen in this visit, listed at once when the market is opened again (owner 2026-12-25). */
const keptTrades = new Map<string, PerpTrade[]>();

/** Where the address bar points inside Perps: the list, or one market ("#/perps/BTC"). Pure. */
export function perpsRoute(hash: string): { coin: string | null } {
  const m = /^#\/perps(?:\/([A-Za-z0-9:_-]{1,32}))?\/?$/.exec(hash);
  return { coin: m?.[1] ?? null };
}

const SORTS: [MarketSort, string][] = [
  ['volume', 'Volume'],
  ['gainers', 'Gainers'],
  ['losers', 'Losers'],
  ['funding', 'Funding'],
  ['oi', 'Open interest'],
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const pct = (n: number | null, digits = 2): string => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`);


export interface PerpsPage {
  show(hash: string): void;
  hide(): void;
}

/** The numbers a market's quick look shows, as label and value, leaving out the ones not known. Pure. */
export function perpPeekStats(m: PerpMarket): [string, string][] {
  const out: [string, string][] = [];
  const f = fundingView(m.fundingHourly);
  if (f) out.push(['Funding 1h', `${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%`], ['Funding yearly', `${f.yearlyPct >= 0 ? '+' : ''}${f.yearlyPct.toFixed(1)}%`]);
  if (m.openInterestUsd !== null) out.push(['Open interest', compactUsd(m.openInterestUsd)]);
  if (m.volume24hUsd !== null) out.push(['Volume 24h', compactUsd(m.volume24hUsd)]);
  out.push(['Max leverage', `${m.maxLeverage}x${m.onlyIsolated ? ' isolated' : ''}`]);
  if (m.oraclePx !== null) out.push(['Oracle', formatPrice(m.oraclePx)]);
  return out.slice(0, 6);
}

/** Rows shown on each side of the order book. */
export const BOOK_LEVELS = 15;
/** Computers show every level Hyperliquid sends (20 a side), so the book fills the column beside the tall chart. */
export const BOOK_LEVELS_WIDE = 20;

/** The order book as drawn: bids and asks side by side by rank, each level's depth as a share of the biggest shown (by size), and the
 * buyers' share of the size shown. Pure. */
export function bookView(b: PerpBook, levels = BOOK_LEVELS): { buyPct: number; rows: { bid: { px: number; sz: number; depth: number } | null; ask: { px: number; sz: number; depth: number } | null }[] } {
  const bids = b.bids.slice(0, levels);
  const asks = b.asks.slice(0, levels);
  const max = Math.max(...bids.map((l) => l.sz), ...asks.map((l) => l.sz), 0);
  const d = (sz: number): number => (max > 0 ? Math.round((sz / max) * 100) : 0);
  const buy = bids.reduce((t, l) => t + l.sz, 0);
  const sell = asks.reduce((t, l) => t + l.sz, 0);
  const rows = Array.from({ length: Math.max(bids.length, asks.length) }, (_, i) => ({
    bid: bids[i] ? { px: bids[i]!.px, sz: bids[i]!.sz, depth: d(bids[i]!.sz) } : null,
    ask: asks[i] ? { px: asks[i]!.px, sz: asks[i]!.sz, depth: d(asks[i]!.sz) } : null,
  }));
  return { buyPct: buy + sell > 0 ? Math.round((buy / (buy + sell)) * 100) : 50, rows };
}

/** One side of the ladder book: each level's price, size, running total from the best price, and depth as a share of the larger
 * side's total (so the bars grow outward from the middle). Pure. */
export interface LadderLevel {
  px: number;
  sz: number;
  total: number;
  depth: number;
}
export function ladderView(b: PerpBook, levels = BOOK_LEVELS_WIDE): { asks: LadderLevel[]; bids: LadderLevel[]; spread: number | null; spreadPct: number | null; buyPct: number } {
  const run = (side: { px: number; sz: number }[]): LadderLevel[] => {
    let t = 0;
    return side.slice(0, levels).map((l) => ({ px: l.px, sz: l.sz, total: (t += l.sz), depth: 0 }));
  };
  const asks = run(b.asks);
  const bids = run(b.bids);
  const max = Math.max(asks[asks.length - 1]?.total ?? 0, bids[bids.length - 1]?.total ?? 0);
  for (const l of [...asks, ...bids]) l.depth = max > 0 ? Math.round((l.total / max) * 100) : 0;
  const ask = b.asks[0]?.px;
  const bid = b.bids[0]?.px;
  const spread = ask !== undefined && bid !== undefined ? ask - bid : null;
  const buy = bids[bids.length - 1]?.total ?? 0;
  const sell = asks[asks.length - 1]?.total ?? 0;
  return { asks, bids, spread, spreadPct: spread !== null && bid ? (spread / ((ask! + bid) / 2)) * 100 : null, buyPct: buy + sell > 0 ? Math.round((buy / (buy + sell)) * 100) : 50 };
}

interface EmailLogin {
  open(): void;
  signedIn(): boolean;
  connectEvm?(): boolean;
}
const emailLogin = (): EmailLogin | undefined => (window as unknown as { AretiaEmailLogin?: EmailLogin }).AretiaEmailLogin;

/** Runs `then` once an Ethereum-style account and its provider are connected (up to 30 seconds). */
function waitForAccount(ready: () => boolean, then: () => void): void {
  let n = 0;
  const id = window.setInterval(() => {
    n++;
    if (ready() && evmProvider()) {
      window.clearInterval(id);
      then();
    } else if (n > 60) window.clearInterval(id);
  }, 500);
}

/**
 * The sheet a Long or Short tap opens without a perps account: the email wallet first (no app needed), or another wallet.
 * `retry` opens the ticket once a wallet is connected.
 */
function connectSheet(ready: () => boolean, retry: () => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'wpp-detail__connect';
  const p = document.createElement('p');
  p.className = 'wpp-detail__note';
  p.textContent = 'Your perps account is an Ethereum-style wallet. Use your email wallet (nothing to install), or connect MetaMask, Rabby or WalletConnect.';
  const close = (): void => void import('./walletInsights').then((i) => i.closeInsight());
  const email = document.createElement('button');
  email.type = 'button';
  email.className = 'wpd-order__connect';
  const login = emailLogin();
  email.textContent = login?.signedIn() ? 'Use my email wallet' : 'Continue with email';
  email.addEventListener('click', () => {
    close();
    const l = emailLogin();
    if (l?.connectEvm?.()) waitForAccount(ready, retry);
    else l?.open();
  });
  const other = document.createElement('button');
  other.type = 'button';
  other.className = 'wpd-order__connect is-quiet';
  other.textContent = 'Connect another wallet';
  other.addEventListener('click', () => {
    close();
    window.setTimeout(() => (document.querySelector<HTMLButtonElement>('header.nav .aw-connect-btn') ?? document.querySelector<HTMLElement>('[data-connect]'))?.click(), 60);
  });
  box.append(p, ...(login ? [email] : []), other);
  return box;
}

/**
 * Phones: the open position as a card (owner, 2026-12-11): the coin and its side and leverage, the profit or loss large on the right,
 * then four figures in a grid (size, value, entry, liquidation). The mark is the price at the top of the page, so it is not repeated.
 */
function phonePositionCard(p: Parameters<typeof positionRow>[0], mark: number | null): HTMLElement {
  const card = document.createElement('div');
  card.className = 'wpp-mcard';
  const pnl = mark !== null ? pnlAt(p, mark) : p.unrealizedPnl;
  const roe = p.marginUsed > 0 ? (pnl / p.marginUsed) * 100 : p.roePct;
  const tone = pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '';
  const head = el('div', 'wpp-mcard__head');
  const who = el('div', 'wpp-mcard__who');
  const line = el('div', 'wpp-mcard__line');
  line.append(el('strong', '', p.coin), el('span', `wpp-pos__side is-${p.side}`, `${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage.value}x`));
  who.append(line, el('small', '', 'Your position'));
  const res = el('div', `wpp-mcard__pnl ${tone}`);
  const money = `${pnl > 0 ? '+' : pnl < 0 ? '−' : ''}$${Math.abs(pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  res.append(el('strong', '', money), el('small', '', roe === null ? '' : `${roe >= 0 ? '+' : ''}${roe.toFixed(2)}%`));
  head.append(coinPic(p.coin, 36), who, res);
  const grid = el('dl', 'wpp-mcard__grid');
  const fact = (k: string, v: string, cls = ''): void => {
    const d = el('div', cls);
    d.append(el('dt', '', k), el('dd', '', v));
    grid.append(d);
  };
  fact('Size', `${Math.abs(p.size).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${p.coin}`);
  fact('Value', compactUsd(Math.abs(p.size) * (mark ?? p.entryPx)));
  fact('Entry', formatPrice(p.entryPx));
  fact('Liq. price', p.liquidationPx === null ? '–' : formatPrice(p.liquidationPx), 'is-liq');
  card.append(head, grid);
  return card;
}

/**
 * A position action (Add / Reduce, TP / SL, Close) in a window in the middle of the screen (owner 2026-12-25): the position's coin,
 * side and figures at the top so the person sees exactly what they are changing, then the form. The window sits on document.body, so the
 * account list redrawing every few seconds underneath does not close it. The status line moves into the window while it is open.
 */
function positionSheet(
  p: Parameters<typeof positionRow>[0],
  mark: number,
  title: string,
  body: HTMLElement,
  said: HTMLElement,
  tone: '' | 'is-danger' = '',
): { close(): void } {
  const home = said.parentElement;
  const d = el('dialog', `wpp-sheet ${tone}`.trim());
  d.setAttribute('aria-label', `${title}: ${p.coin}`);
  const head = el('header', 'wpp-sheet__head');
  const who = el('div', 'wpp-sheet__who');
  const line = el('div', 'wpp-sheet__line');
  line.append(el('strong', '', p.coin), el('span', `wpp-pos__side is-${p.side}`, `${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage.value}x`));
  who.append(el('small', '', title), line);
  const x = el('button', 'wpp-sheet__x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Close');
  head.append(coinPic(p.coin, 40), who, x);
  const pnl = pnlAt(p, mark);
  const roe = p.marginUsed > 0 ? (pnl / p.marginUsed) * 100 : null;
  const facts = el('dl', 'wpp-sheet__facts');
  const fact = (k: string, v: string, cls = ''): void => {
    const f = el('div', cls);
    f.append(el('dt', '', k), el('dd', '', v));
    facts.append(f);
  };
  fact('Size', compactUsd(Math.abs(p.size) * mark));
  fact('Entry', formatPrice(p.entryPx));
  fact('Mark', formatPrice(mark));
  fact(
    'Profit / loss',
    `${pnl > 0 ? '+' : pnl < 0 ? '−' : ''}$${Math.abs(pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${roe === null ? '' : ` (${roe >= 0 ? '+' : ''}${roe.toFixed(1)}%)`}`,
    pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '',
  );
  const was = body.hidden;
  body.hidden = false;
  d.append(head, facts, body, said);
  document.body.append(d);
  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    body.hidden = was;
    home?.append(said);
    if (d.open) d.close();
    d.classList.add('is-leaving');
    window.setTimeout(() => d.parentNode?.removeChild(d), 160);
  };
  x.addEventListener('click', close);
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  d.addEventListener('click', (e) => {
    if (e.target === d) close();
  });
  if (typeof d.showModal === 'function') d.showModal();
  else d.setAttribute('open', '');
  return { close };
}

export function initPerps(root: HTMLElement, o: { client?: HlClient; stream?: HlStream; evmAccount?: () => string | null } = {}): PerpsPage {
  // Phase 3: with the Labs test-network switch on, the whole page reads Hyperliquid's test network, so a market's number in an order is
  // the test network's own.
  const testnet = perpsTestnet();
  const client = o.client ?? createHlClient({ testnet });
  const stream = o.stream ?? createHlStream({ testnet });
  let markets: PerpMarket[] | null = null;
  let failed = false;
  let sort: MarketSort = 'volume';
  /** Long or short chosen from a market's quick look: the order ticket opens as soon as that market's page is drawn. */
  let pendingSide: boolean | null = null;
  let query = '';
  let visible = false;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let stopMids: (() => void) | null = null;
  let detail: { coin: string; dispose(): void } | null = null;
  const priceCells = new Map<string, HTMLElement>();
  /** Under each open position in the account: Close position, and Take profit / Stop loss set in place. Null when trading is off here. */
  const lastSaid = new Map<string, { text: string; until: number }>();
  function positionActions(p: Parameters<typeof positionRow>[0]): HTMLElement | null {
    const a = o.evmAccount?.() ?? null;
    const mode = tradingMode(a);
    const provider = evmProvider();
    const market = markets?.find((x) => x.coin === p.coin);
    if (mode === 'off' || !a || !provider || !market) return null;
    const box = el('div', 'wpp-pos__actions');
    const said = el('p', 'wpp-acct__said');
    // The list is redrawn every few seconds: the last answer for this market is kept and shown again for 20 seconds.
    const keep = lastSaid.get(p.coin);
    if (keep && keep.until > Date.now()) said.textContent = keep.text;
    new MutationObserver(() => lastSaid.set(p.coin, { text: said.textContent ?? '', until: Date.now() + 20_000 })).observe(said, { childList: true, characterData: true, subtree: true });
    const had = acct.exitsFor(p.coin);
    const tpsl = el('button', 'wpp-acct__act', had.tp || had.sl ? 'Edit TP / SL' : 'TP / SL');
    tpsl.type = 'button';
    const close = el('button', 'wpp-acct__act is-close', 'Close position');
    close.type = 'button';
    close.dataset.posAct = 'close';
    close.dataset.coin = p.coin;
    const form = el('form', 'wpp-acct__exits');
    form.hidden = true;
    const long = p.size > 0;
    const field = (label: string, hint: string): HTMLInputElement => {
      const l = el('label', 'wpp-acct__exit');
      const i = el('input');
      i.inputMode = 'decimal';
      i.placeholder = hint;
      i.autocomplete = 'off';
      l.append(el('span', '', label), i);
      form.append(l);
      return i;
    };
    const tp = field('Take profit', long ? 'Price above entry' : 'Price below entry');
    const sl = field('Stop loss', long ? 'Price below entry' : 'Price above entry');
    // Editing: the current prices are filled in; clearing a box removes that exit.
    if (had.tp?.trigger) tp.value = String(had.tp.trigger.px);
    if (had.sl?.trigger) sl.value = String(had.sl.trigger.px);
    const save = el('button', 'wpp-acct__act is-save', had.tp || had.sl ? 'Save' : 'Set');
    save.type = 'submit';
    form.append(save);
    let sheet: { close(): void } | null = null;
    const markNow = (): number => market.midPx ?? market.markPx;
    tpsl.addEventListener('click', () => {
      sheet?.close();
      sheet = positionSheet(p, markNow(), had.tp || had.sl ? 'Edit take profit / stop loss' : 'Set take profit / stop loss', form, said);
      tp.focus();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const num = (i: HTMLInputElement): number | null => {
        const n = Number(i.value.replace(/[,$\s]/g, ''));
        return i.value.trim() && Number.isFinite(n) && n > 0 ? n : null;
      };
      const t = num(tp);
      const s = num(sl);
      const old = acct.exitsFor(p.coin);
      if (!t && !s && !old.tp && !old.sl) return void (said.textContent = 'Enter a take profit or a stop loss price.');
      const mark = market.midPx ?? market.markPx;
      if (t && (long ? t <= mark : t >= mark)) return void (said.textContent = `Take profit must be ${long ? 'above' : 'below'} the current price of ${formatPrice(mark)}.`);
      if (s && (long ? s >= mark : s <= mark)) return void (said.textContent = `Stop loss must be ${long ? 'below' : 'above'} the current price of ${formatPrice(mark)}.`);
      save.disabled = true;
      said.textContent = 'Setting…';
      void import('./walletPerpsTrade')
        .then(async (m) => {
          // A changed exit moves in place (one request); a cleared one is cancelled; a new one is placed.
          const steps: string[] = [];
          for (const [kind, o2, now] of [['tp', old.tp, t], ['sl', old.sl, s]] as const) {
            if (!o2 || now === o2.trigger?.px) continue;
            if (now) await m.moveExit({ market, oid: o2.oid, size: p.size, kind, price: now, mode, account: a, provider });
            else await m.cancelOrder({ asset: market.asset, oid: o2.oid, mode, account: a, provider });
            steps.push(`${kind === 'tp' ? 'Take profit' : 'Stop loss'} ${now ? `moved to ${formatPrice(now)}` : 'removed'}`);
          }
          const tNew = t && !old.tp ? t : null;
          const sNew = s && !old.sl ? s : null;
          if (tNew || sNew) {
            const msg = await m.setExits({ market, size: p.size, takeProfit: tNew, stopLoss: sNew, mode, account: a, provider });
            if (/error|reject|invalid|cannot|must/i.test(msg)) throw new Error(msg);
            steps.push(`${tNew ? 'Take profit' : 'Stop loss'} set`);
          }
          return steps.length ? `${steps.join(' · ')}.` : 'Nothing changed.';
        })
        .then((msg) => {
          said.textContent = msg || 'Set.';
          sheet?.close();
          form.hidden = true;
          acct.refresh();
        })
        .catch((err: unknown) => (said.textContent = err instanceof Error ? `Not set: ${err.message.slice(0, 160)}` : 'Not set.'))
        .finally(() => (save.disabled = false));
    });
    // Closing asks first, in a window in the middle of the screen, with the position and what closing it now would settle (owner 2026-12-25).
    close.addEventListener('click', () => {
      sheet?.close();
      const mark = markNow();
      const pnl = pnlAt(p, mark);
      const ask = el('div', 'wpp-sheet__ask');
      const money = `$${Math.abs(pnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      ask.append(
        el('p', 'wpp-sheet__q', 'Are you about to close this trading position?'),
        el(
          'p',
          'wpp-sheet__fine',
          `The whole ${p.side} is closed at the market price, about ${formatPrice(mark)}. About ${money} ${pnl >= 0 ? 'profit' : 'loss'} is settled into your perps balance; the final figure can differ slightly as the price moves.`,
        ),
      );
      const btns = el('div', 'wpp-sheet__btns');
      const keep = el('button', 'wpp-sheet__keep', 'Keep it open');
      keep.type = 'button';
      const yes = el('button', 'wpp-sheet__yes', 'Yes, close position');
      yes.type = 'button';
      btns.append(keep, yes);
      ask.append(btns);
      const s2 = positionSheet(p, mark, 'Close position', ask, said, 'is-danger');
      sheet = s2;
      keep.addEventListener('click', () => s2.close());
      keep.focus();
      yes.addEventListener('click', () => {
        yes.disabled = true;
        keep.disabled = true;
        close.disabled = true;
        yes.textContent = 'Closing…';
        void import('./walletPerpsTrade')
          .then((m) => m.closePosition({ market, size: p.size, mid: market.midPx ?? market.markPx, mode, account: a, provider }))
          .then((msg) => {
            if (msg) said.textContent = msg;
            s2.close();
            acct.refresh();
          })
          .catch((err: unknown) => {
            said.textContent = err instanceof Error ? `Not closed: ${err.message.slice(0, 160)}` : 'Not closed.';
            yes.disabled = false;
            keep.disabled = false;
            yes.textContent = 'Try again';
          })
          .finally(() => (close.disabled = false));
      });
    });
    // Add to or reduce the position, or (isolated only) move margin in or out, which moves the liquidation price (owner 2026-12-13).
    const adjustBtn = el('button', 'wpp-acct__act', 'Add / Reduce');
    adjustBtn.type = 'button';
    adjustBtn.dataset.posAct = 'adjust';
    adjustBtn.dataset.coin = p.coin;
    const adj = el('form', 'wpp-acct__exits wpp-acct__adjust');
    adj.hidden = true;
    const isolated = p.leverage.type === 'isolated';
    type Act = 'add' | 'reduce' | 'margin+' | 'margin-';
    let act: Act = 'add';
    const seg = el('div', 'wpp-acct__seg');
    seg.setAttribute('role', 'group');
    const acts: [Act, string][] = [['add', 'Add size'], ['reduce', 'Reduce size']];
    if (isolated) acts.push(['margin+', 'Add margin'], ['margin-', 'Remove margin']);
    const amountLabel = el('label', 'wpp-acct__exit');
    const amountIn = el('input');
    amountIn.inputMode = 'decimal';
    amountIn.autocomplete = 'off';
    amountLabel.append(el('span', '', 'Amount (USD)'), amountIn);
    const chips = el('div', 'wpp-acct__chips');
    const note = el('p', 'wpp-acct__note');
    const posUsd = Math.abs(p.size) * (market.midPx ?? market.markPx);
    const paintAct = (): void => {
      for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.act === act));
      amountIn.placeholder = act === 'reduce' ? `Up to ${formatPrice(posUsd)}` : 'Amount in dollars';
      chips.hidden = act !== 'reduce';
      note.textContent =
        act === 'add' ? 'Adds to the position at the market price, at its current leverage. More size usually moves the liquidation price closer.'
        : act === 'reduce' ? 'Takes part of the position off at the market price; the profit or loss on that part is settled.'
        : act === 'margin+' ? 'Moves money from your available balance into this position: the liquidation price moves further away.'
        : 'Takes margin back out of this position: the liquidation price moves closer.';
      if (!isolated) note.textContent += ' This is a cross position: its liquidation price depends on your whole balance, so depositing more pushes it further away.';
    };
    for (const [k, label] of acts) {
      const b = el('button', 'wpp-acct__segbtn', label);
      b.type = 'button';
      b.dataset.act = k;
      b.addEventListener('click', () => {
        act = k;
        paintAct();
      });
      seg.append(b);
    }
    for (const pct of [25, 50, 100]) {
      const c = el('button', 'wpp-acct__chip', `${pct}%`);
      c.type = 'button';
      c.addEventListener('click', () => {
        amountIn.value = ((posUsd * pct) / 100).toFixed(2);
      });
      chips.append(c);
    }
    const go = el('button', 'wpp-acct__act is-save', 'Confirm');
    go.type = 'submit';
    adj.append(seg, amountLabel, chips, note, go);
    paintAct();
    adjustBtn.addEventListener('click', () => {
      sheet?.close();
      sheet = positionSheet(p, markNow(), 'Add / Reduce', adj, said);
      amountIn.focus();
    });
    adj.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = Number(amountIn.value.replace(/[,$\s]/g, ''));
      if (!Number.isFinite(n) || n <= 0) return void (said.textContent = 'Enter an amount in dollars.');
      const mid = market.midPx ?? market.markPx;
      // A reduce that takes the whole position off is allowed below $10; anything else follows the $10 smallest order.
      if ((act === 'add' || (act === 'reduce' && n < posUsd - 0.01)) && n < 10) return void (said.textContent = 'Smallest order is $10.');
      go.disabled = true;
      said.textContent = act === 'margin+' || act === 'margin-' ? 'Moving margin…' : 'Placing the order…';
      void import('./walletPerpsTrade')
        .then((m) =>
          act === 'add' || act === 'reduce'
            ? m.resizePosition({ market, size: p.size, usd: act === 'add' ? n : -n, mid, mode, account: a, provider })
            : m.adjustMargin({ market, long, usd: act === 'margin+' ? n : -n, mode, account: a, provider }),
        )
        .then((msg) => {
          if (msg) {
            said.textContent = msg;
            sheet?.close();
            adj.hidden = true;
            amountIn.value = '';
          }
          acct.refresh();
        })
        .catch((err: unknown) => (said.textContent = err instanceof Error ? `Not done: ${err.message.slice(0, 160)}` : 'Not done.'))
        .finally(() => (go.disabled = false));
    });
    const row = el('div', 'wpp-acct__actrow');
    if (window.matchMedia('(max-width: 720px)').matches) {
      // Phones: Add / Reduce and Close position sit in one drop-down beside TP / SL (owner 2026-12-13).
      const dd = el('div', 'wpp-acct__dd');
      const ddBtn = el('button', 'wpp-acct__act wpp-acct__ddbtn', 'Manage ▾');
      ddBtn.type = 'button';
      ddBtn.setAttribute('aria-haspopup', 'true');
      ddBtn.setAttribute('aria-expanded', 'false');
      const list = el('div', 'wpp-acct__ddlist');
      list.hidden = true;
      const setOpen = (on: boolean): void => {
        list.hidden = !on;
        ddBtn.setAttribute('aria-expanded', String(on));
      };
      ddBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(list.hidden !== false);
      });
      list.addEventListener('click', () => setOpen(false));
      document.addEventListener('click', (e) => { if (!dd.contains(e.target as Node)) setOpen(false); });
      list.append(adjustBtn, close);
      dd.append(ddBtn, list);
      row.append(tpsl, dd);
    } else row.append(adjustBtn, tpsl, close);
    box.append(row, adj, form, said);
    return box;
  }
  // Phase 2: the person's own account (read only), shown above the markets and, for one market, on its page.
  /** The open position's leverage and margin mode in a market, for the order ticket to start from. */
  const posLev = (coin: string): { value: number; cross: boolean } | null => {
    const p = acct.positionFor(coin);
    return p ? { value: p.leverage.value, cross: p.leverage.type !== 'isolated' } : null;
  };
  /** Add funds / Withdraw, signed by the connected Ethereum-style wallet. */
  function openPerpFunds(tab: 'deposit' | 'withdraw', available: number | null, quick = false, amount?: string): void {
    const a = o.evmAccount?.() ?? null;
    const provider = evmProvider();
    if (!a || !provider) {
      // No Ethereum wallet yet: open the wallet picker instead of a dead end.
      const connect = document.querySelector<HTMLButtonElement>('header.nav .aw-connect-btn');
      if (connect) connect.click();
      else window.alert('Connect an Ethereum-style wallet (MetaMask, Rabby or WalletConnect) first: your perps account is that wallet\'s address.');
      return;
    }
    void import('./walletPerpsFunds').then((f) => f.openFunds({ mode: testnet ? 'testnet' : 'mainnet', account: a, provider, available, tab, quick, ...(amount ? { amount } : {}), onDone: () => acct.refresh() }));
  }
  // "Move to Perps" from Deposit (walletDeposit.ts sets this flag): Add funds opens by itself once the wallet is known (up to 20 s),
  // whether Perps is opened now or was already open.
  const askedFunds = (): void => {
    let asked: string | null = null;
    try {
      asked = sessionStorage.getItem('aretia:open-perp-funds');
      if (asked !== '1' && asked !== 'withdraw') return;
      sessionStorage.removeItem('aretia:open-perp-funds');
    } catch {
      return;
    }
    const t0 = Date.now();
    const wait = window.setInterval(() => {
      if ((o.evmAccount?.() && evmProvider()) || Date.now() - t0 > 20_000) {
        window.clearInterval(wait);
        // '1' adds to perps (Spot to Perps); 'withdraw' takes from perps back to this wallet (Perps to Spot).
        openPerpFunds(asked === 'withdraw' ? 'withdraw' : 'deposit', asked === 'withdraw' ? acct.available() : null);
      }
    }, 300);
  };
  window.addEventListener('hashchange', askedFunds);
  window.setTimeout(askedFunds, 0);
  const acct = accountView({
    evmAccount: o.evmAccount ?? (() => null),
    funds: (tab, available, quick) => openPerpFunds(tab, available, quick),
    transfer: () => {
      const a = o.evmAccount?.() ?? null;
      const provider = evmProvider();
      if (!a || !provider) return openPerpFunds('deposit', null);
      void import('./walletPerpsTransfer').then((t) =>
        t.openTransfer({
          account: a,
          provider,
          testnet,
          walletUsdc: async () => {
            const r = await fetch(testnet ? 'https://sepolia-rollup.arbitrum.io/rpc' : 'https://arb1.arbitrum.io/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: testnet ? '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d' : '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', data: '0x70a08231' + a.slice(2).toLowerCase().padStart(64, '0') }, 'latest'] }) });
            const j = (await r.json()) as { result?: string };
            return typeof j.result === 'string' && /^0x[0-9a-fA-F]+$/.test(j.result) ? Number(BigInt(j.result)) / 1e6 : null;
          },
          funds: (tab, amount) => openPerpFunds(tab, acct.available(), false, amount),
          onDone: () => acct.refresh(),
        }),
      );
    },
    openMarket: (coin) => (location.hash = `#/perps/${encodeURIComponent(coin)}`),
    actions: (p) => positionActions(p),
    client: createHlAccountClient({ testnet }),
    testnet,
    cancel: (coin, oid) => {
      const a = o.evmAccount?.() ?? null;
      const mode = tradingMode(a);
      const provider = evmProvider();
      const asset = markets?.find((x) => x.coin === coin)?.asset;
      // Never a silent no: each reason the order cannot be cancelled here is said in words.
      if (mode === 'off') return Promise.reject(new Error('Trading is switched off here.'));
      if (!a || !provider) return Promise.reject(new Error('Connect the wallet you trade perps with first.'));
      if (asset === undefined) return Promise.reject(new Error('Markets are still loading. Try again in a moment.'));
      return import('./walletPerpsTrade').then((t) => t.cancelOrder({ asset, oid, mode, account: a, provider }));
    },
  });

  const load = async (): Promise<void> => {
    // One shared read of the markets (walletPerpsInline.ts keeps it, and the last list on the device), instead of a second one here.
    const inline = await import('./walletPerpsInline');
    if (!markets && inline.keptPerps()) markets = [...inline.keptPerps()!];
    try {
      await inline.preloadPerps(client);
      const rows = inline.keptPerps();
      if (!rows || rows.length === 0) throw new Error('empty');
      markets = [...rows];
      failed = false;
    } catch {
      failed = markets === null;
    }
    if (visible && !detail && root.dataset.perpsView === 'home') {
      // Already on screen: refresh what changed in place. Drawing the page again every 15 seconds made it flash (every logo reloaded).
      if (homeRefresh && listView.isConnected && listView.childElementCount > 0) homeRefresh();
      else void drawHome();
    }
  };

  const listView = el('div', 'wpp');
  const detailView = el('div', 'wpp-detail');
  root.replaceChildren(listView, detailView);
  // A market's page draws a chart: the chart code and its library are fetched in the background now, so the first one opens quickly.
  void import('./walletTvChart').then((t) => t.preloadChartingLibrary());

  /** The Perps tab: the title, a line to your account, and every market with its filters (walletPerpsInline.ts). */
  let homeBoard: HTMLElement | null = null;
  /** Set while the Perps tab is drawn: updates it in place on the 15-second refresh. */
  let homeRefresh: (() => void) | null = null;
  /** Each drawing of the Perps tab has a number: one that was overtaken while it waited stops (two ran at once and doubled Top movers). */
  let homeDraw = 0;
  async function drawHome(): Promise<void> {
    const my = ++homeDraw;
    homeRefresh = null;
    priceCells.clear();
    listView.replaceChildren();
    const head = el('header', 'wpp-home__head');
    const titles = el('div', 'wpp__titles');
    titles.append(el('h1', 'wpp-home__title', 'Perps'), el('p', 'wpp__sub', testnet ? 'Test network: play money' : 'Long or short with leverage'));
    const mine = el('a', 'wpp-home__mine');
    mine.href = '#/perps/account';
    mine.append(el('span', '', 'Your perps'), el('span', 'wpp-home__chev', '›'));
    mine.setAttribute('aria-label', 'Your perps: positions, open orders and trades');
    head.append(titles, mine);
    listView.append(head);
    if (!homeBoard) {
      const m = await import('./walletPerpsInline');
      if (my !== homeDraw) return;
      // No Tokens · Stocks switch here: Perps is a tab of its own.
      const none = el('span');
      none.hidden = true;
      homeBoard = m.perpsBoard({ assets: none, client, hold: (mk, from) => peekMarket(mk, from) });
    }
    if (appHash().replace(/\/$/, '') !== '#/perps') return;
    // Top movers first (once the markets are in), then every market under its own heading.
    const m = await import('./walletPerpsInline');
    if (my !== homeDraw) return;
    const moversHost = el('section', 'wpp-home__sec');
    let moversKey = '';
    const paintMovers = (): void => {
      const rows = m.keptPerps();
      // The same movers in the same order: leave the cards as they are rather than rebuild them (no flash).
      const key = rows ? m.topMovers(rows).map((r) => `${r.coin}:${r.change24h?.toFixed(1) ?? ''}`).join('|') : '';
      if (key === moversKey && moversHost.childElementCount > 0) return;
      moversKey = key;
      moversHost.replaceChildren();
      if (!rows || m.topMovers(rows).length === 0) return;
      moversHost.append(el('h2', 'wpp-home__h', 'Top movers'), m.moversStrip(rows, (coin) => (location.hash = `#/perps/${encodeURIComponent(coin)}`), (mk, from) => peekMarket(mk, from)));
    };
    paintMovers();
    if (!m.keptPerps()) void m.preloadPerps(client).then(paintMovers, () => undefined);
    if (isDeskPerps()) {
      // Computer screen: every market in one sortable table, like an exchange's market list.
      listView.dataset.desk = '1';
      const table = deskTable({
        rows: () => m.keptPerps(),
        open: (coin) => (location.hash = `#/perps/${encodeURIComponent(coin)}`),
        priceCell: (coin, cell) => priceCells.set(coin, cell),
      });
      if (!m.keptPerps()) void m.preloadPerps(client).then(() => table.redraw(), () => undefined);
      listView.append(moversHost, el('h2', 'wpp-home__h', 'All markets'), table);
      homeRefresh = (): void => {
        paintMovers();
        table.redraw();
      };
      return;
    }
    delete listView.dataset.desk;
    listView.append(moversHost, el('h2', 'wpp-home__h', 'All markets'), homeBoard);
    homeRefresh = paintMovers;
  }

  /** "Your perps": the account (positions, open orders, recent trades), the one part of the old list page that Markets does not show. */
  function drawAccount(): void {
    homeRefresh = null;
    priceCells.clear();
    listView.replaceChildren();
    // No header: the page starts with the account value (back is the phone's own gesture or the bottom bar).
    listView.append(acct.el);
  }

  function drawList(): void {
    priceCells.clear();
    listView.replaceChildren();
    const head = el('header', 'wpp__head');
    const titles = el('div', 'wpp__titles');
    titles.append(el('h2', 'wpp__title', 'Perpetual Market'), el('p', 'wpp__sub', testnet ? 'Test network: play money, for trying trading out.' : 'Long or short with leverage. Prices in US dollars.'));
    head.append(titles, el('span', 'wpp__badge', testnet ? 'Testnet' : 'Preview'));
    // Tokens · Perps · Stocks, as on Markets: Tokens and Stocks go back to Markets with that list.
    listView.append(head, acct.el);

    const search = el('input', 'wapp__input wpp__search');
    search.type = 'search';
    search.placeholder = 'Search markets';
    search.value = query;
    search.setAttribute('aria-label', 'Search markets');
    search.addEventListener('input', () => {
      query = search.value.trim().toUpperCase();
      drawRows(list);
    });
    const chips = el('div', 'wpp__chips');
    chips.setAttribute('role', 'tablist');
    for (const [id, label] of SORTS) {
      const b = el('button', 'wpp__chip', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(sort === id));
      b.addEventListener('click', () => {
        sort = id;
        chips.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        drawRows(list);
      });
      chips.append(b);
    }
    listView.append(search, chips);
    const list = el('div', 'wpp__list');
    listView.append(list);
    drawRows(list);
  }

  function drawRows(list: HTMLElement): void {
    priceCells.clear();
    list.replaceChildren();
    if (markets === null) {
      list.append(failed ? el('p', 'wpp__empty', 'The markets did not load. Trying again in a few seconds.') : listSkeleton(10, 'Loading markets'));
      return;
    }
    const rows = sortMarkets(markets, sort).filter((m) => !query || m.coin.toUpperCase().includes(query));
    if (rows.length === 0) {
      list.append(el('p', 'wpp__empty', 'No market matches.'));
      return;
    }
    for (const m of rows) {
      const row = el('button', 'wpp-row');
      row.type = 'button';
      row.setAttribute('aria-label', `${m.coin}, ${formatPrice(m.markPx)}, ${pct(m.change24h)} today`);
      const text = el('span', 'wpp-row__text');
      const line = el('span', 'wpp-row__line');
      line.append(el('strong', '', m.coin), el('span', 'wpp-row__lev', `${m.maxLeverage}x`));
      const f = fundingView(m.fundingHourly);
      text.append(line, el('small', 'wpp-row__sub', `Vol ${compactUsd(m.volume24hUsd)} · OI ${compactUsd(m.openInterestUsd)}${f ? ` · Fund ${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : ''}`));
      const side = el('span', 'wpp-row__side');
      const price = el('strong', 'wpp-row__price', formatPrice(m.midPx ?? m.markPx));
      priceCells.set(m.coin, price);
      const chg = el('span', `wpp-row__chg${m.change24h === null ? '' : m.change24h >= 0 ? ' is-up' : ' is-down'}`, pct(m.change24h));
      side.append(price, chg);
      row.append(coinPic(m.coin, 44), text, side);
      row.addEventListener('click', () => {
        location.hash = `#/perps/${encodeURIComponent(m.coin)}`;
      });
      // Press and hold: a quick look at the market over the list, with Long and Short where trading is open (walletPeek.ts).
      addHold(row, () => peekMarket(m, row));
      list.append(row);
    }
  }

  function peekMarket(m: PerpMarket, from: HTMLElement): void {
    const card = el('div', 'wapp-peek__card');
    const head = el('div', 'wapp-peek__head');
    const pic = coinPic(m.coin, 44);
    pic.classList.add('wapp-peek__logo');
    const who = el('div', 'wapp-peek__who');
    who.append(el('strong', '', `${m.coin} perp`), el('span', '', `${testnet ? 'Test network · ' : ''}up to ${m.maxLeverage}x`));
    head.append(pic, who);
    const priceRow = el('div', 'wapp-peek__price');
    priceRow.append(el('strong', '', formatPrice(m.midPx ?? m.markPx)));
    if (m.change24h !== null) priceRow.append(el('span', `wapp-peek__chg ${m.change24h >= 0 ? 'is-up' : 'is-down'}`, pct(m.change24h)));
    const stats = el('dl', 'wapp-peek__stats');
    for (const [k, v] of perpPeekStats(m)) {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      stats.append(d);
    }
    card.append(head, priceRow, stats);
    const p = acct.positionFor(m.coin);
    if (p) {
      const mine = el('p', `wpp-peek__pos ${p.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}`);
      mine.textContent = `Your ${p.side}: ${Math.abs(p.size)} ${m.coin} at ${p.leverage.value}x · ${p.unrealizedPnl >= 0 ? '+' : '−'}$${Math.abs(p.unrealizedPnl).toFixed(2)}`;
      card.append(mine);
    }
    const go = (side: boolean | null): void => {
      pendingSide = side;
      location.hash = `#/perps/${encodeURIComponent(m.coin)}`;
    };
    const items: QuickLookItem[] = [{ text: 'Open chart', glyph: PEEK_ICONS.chart, run: () => go(null) }];
    if (tradingMode(o.evmAccount?.() ?? null) !== 'off') {
      items.push({ text: `Long ${m.coin}`, glyph: 'M6 15l6-6 6 6', run: () => go(true), cls: 'is-long' }, { text: `Short ${m.coin}`, glyph: 'M6 9l6 6 6-6', run: () => go(false), cls: 'is-short' });
    }
    openQuickLook({ label: `${m.coin} perp at a glance`, card, items }, from);
  }

  function openDetail(coin: string): void {
    if (detail?.coin === coin) return;
    detail?.dispose();
    const m = markets?.find((x) => x.coin === coin) ?? null;
    detailView.replaceChildren();
    const ctl = new AbortController();
    const stops: (() => void)[] = [];
    let chart: { dispose(): void; setInterval?(i: string): void; setLines?(l: readonly { price: number; text: string; color: string }[]): void } | null = null;
    // Your position on the chart, kept in step with the account: entry, liquidation, take profit and stop loss.
    const chartLines = (): void => {
      const p = acct.positionFor(coin);
      if (!p) return chart?.setLines?.([]);
      const x = acct.exitsFor(coin);
      const lines: { price: number; text: string; color: string }[] = [{ price: p.entryPx, text: `Entry · ${p.size > 0 ? 'Long' : 'Short'}`, color: '#8b8fa3' }];
      if (p.liquidationPx) lines.push({ price: p.liquidationPx, text: 'Liquidation', color: '#f59e0b' });
      // What the position would make or lose if that exit fills, e.g. "Take profit (+$2.33)" (before fees).
      const usd = (px: number): string => {
        const v = pnlAt(p, px);
        return `${v < 0 ? '−' : '+'}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      };
      if (x.tp?.trigger) lines.push({ price: x.tp.trigger.px, text: `Take profit (${usd(x.tp.trigger.px)})`, color: '#16c784' });
      if (x.sl?.trigger) lines.push({ price: x.sl.trigger.px, text: `Stop loss (${usd(x.sl.trigger.px)})`, color: '#ea3943' });
      chart?.setLines?.(lines);
    };
    acct.onChange(() => detail?.coin === coin && chartLines());
    const linesTimer = setInterval(chartLines, 3000);
    stops.push(() => clearInterval(linesTimer));
    detail = {
      coin,
      dispose: () => {
        ctl.abort();
        stops.forEach((s) => s());
        chart?.dispose();
        detail = null;
      },
    };

    const top = el('div', 'wpp-detail__top');
    const back = el('button', 'wpp-detail__back');
    back.type = 'button';
    back.setAttribute('aria-label', 'Back to the markets');
    back.textContent = '‹';
    back.addEventListener('click', () => {
      location.hash = '#/perps';
    });
    const who = el('div', 'wpp-detail__who');
    const line = el('div', 'wpp-row__line');
    line.append(el('strong', '', `${coin}-USD`), el('span', 'wpp-row__lev', m ? `${m.maxLeverage}x` : ''));
    who.append(line, el('small', 'wpp-row__sub', 'Perpetual'));
    top.append(back, coinPic(coin, 40), who);
    const head = el('div', 'wpp-detail__price');
    const big = el('strong', '', m ? formatPrice(m.midPx ?? m.markPx) : '–');
    const chg = el('span', `wpp-row__chg${m?.change24h == null ? '' : m.change24h >= 0 ? ' is-up' : ' is-down'}`, pct(m?.change24h ?? null));
    head.append(big, chg);
    stops.push(
      // Each market's best bid and ask, about ten times a second (the all-markets feed only sends every few seconds).
      stream.onPrice(coin, (p) => {
        big.textContent = formatPrice(p);
      }),
    );

    const chartHost = el('div', 'wpp-detail__chart');
    const tfs = el('div', 'wpp-detail__tfs');
    for (const [iv, label] of [['1', '1m'], ['15', '15m'], ['60', '1H'], ['240', '4H'], ['1D', '1D']] as const) {
      const b = el('button', 'wpp-detail__tf', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(iv === '15'));
      b.addEventListener('click', () => {
        tfs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        chart?.setInterval?.(iv);
      });
      tfs.append(b);
    }
    // On a computer the chart is TradingView's full one (its own toolbar with timeframes, chart types, indicators and drawing tools);
    // on a phone it stays the clean chart with the page's own timeframe buttons.
    const deskChart = isDeskPerps();
    // Its candles are read now, while the chart code and library start, instead of after.
    warmPerpCandles(client, coin);
    void import('./walletTvChart').then(({ mountTvChart }) => {
      if (ctl.signal.aborted) return;
      chart = mountTvChart(
        chartHost,
        { chain: 'ethereum', pool: `hyperliquid-${coin}`, symbol: `${coin}-USD`, interval: '15', ...(deskChart ? { toolbar: true } : { minimal: true }), priceHint: m?.markPx ?? null, title: `${coin} perpetual chart` },
        (_currency, label) => createPerpDatafeed({ coin, label, markPx: m?.markPx ?? 1, client, stream }),
      );
    });

    const stats = el('dl', 'wpp-detail__stats');
    const stat = (k: string, v: string): void => {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      stats.append(d);
    };
    if (m) {
      const f = fundingView(m.fundingHourly);
      stat('Mark price', formatPrice(m.markPx));
      stat('Oracle price', formatPrice(m.oraclePx));
      stat('24h volume', compactUsd(m.volume24hUsd));
      stat('Open interest', compactUsd(m.openInterestUsd));
      // Short labels so each fits on one line beside its number on a phone ("Funding / hour" wrapped).
      stat('Funding 1h', f ? `${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : '–');
      stat('Funding 1y', f ? pct(f.yearlyPct, 1) : '–');
      stat('Max leverage', `${m.maxLeverage}x${m.onlyIsolated ? ' (isolated only)' : ''}`);
    }

    let bestBid: number | null = null;
    let bestAsk: number | null = null;
    const bookBox = el('section', 'wpp-book');
    // Order book | Trades, as in an exchange app: both live from Hyperliquid's stream.
    const bookTabs = el('div', 'wpp-book__tabs');
    bookTabs.setAttribute('role', 'tablist');
    const bookBody = el('div', 'wpp-book__body');
    const tradesBody = el('div', 'wpp-book__body wpp-trades');
    tradesBody.hidden = true;
    const tabBtn = (label: string, on: boolean, show: () => void): HTMLButtonElement => {
      const t = el('button', 'wpp-book__tab', label);
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(on));
      t.addEventListener('click', () => {
        for (const x of bookTabs.children) x.setAttribute('aria-selected', String(x === t));
        show();
      });
      return t;
    };
    bookTabs.append(
      tabBtn('Order book', true, () => ((bookBody.hidden = false), (tradesBody.hidden = true))),
      tabBtn('Trades', false, () => ((bookBody.hidden = true), (tradesBody.hidden = false))),
    );
    bookBox.append(bookTabs, bookBody, tradesBody);
    // Trades: newest on top, the latest 40, each new one drawn on the next screen frame.
    const tradeHeads = el('div', 'wpp-trades__row wpp-trades__heads');
    tradeHeads.append(el('span', '', 'Time'), el('span', '', 'Price (USD)'), el('span', '', `Qty (${coin})`));
    const tradeList = el('div', 'wpp-trades__list');
    tradesBody.append(tradeHeads, tradeList);
    tradeList.append(el('p', 'wpp__empty', 'Waiting for trades…'));
    let tradesShown: PerpTrade[] = [];
    let tradesPending: PerpTrade[] = [...(keptTrades.get(coin) ?? [])];
    let tradesFrame = 0;
    const clock = (t: number): string => new Date(t).toLocaleTimeString('en-GB', { hour12: false });
    const drawTrades = (): void => {
      tradesFrame = 0;
      const fresh = tradesPending;
      tradesPending = [];
      const seen = new Set(tradesShown.map((t) => t.id));
      const add = fresh.filter((t) => !seen.has(t.id)).sort((a, b) => b.time - a.time);
      if (add.length === 0) return;
      tradesShown = [...add, ...tradesShown].sort((a, b) => b.time - a.time).slice(0, 40);
      keptTrades.set(coin, tradesShown);
      tradeList.replaceChildren(
        ...tradesShown.map((t) => {
          const r = el('div', `wpp-trades__row is-${t.side}${add.includes(t) && tradesShown.length > add.length ? ' is-new' : ''}`);
          r.append(el('span', 'wpp-trades__time', clock(t.time)), el('span', 'wpp-trades__px', formatPrice(t.px)), el('span', 'wpp-trades__sz', qty(t.sz)));
          return r;
        }),
      );
    };
    stops.push(
      stream.onTrades(coin, (t) => {
        tradesPending.push(...t);
        if (!tradesFrame) tradesFrame = requestAnimationFrame(drawTrades);
      }),
      () => {
        if (tradesFrame) cancelAnimationFrame(tradesFrame);
        tradesFrame = 0;
      },
    );
    if (tradesPending.length > 0) tradesFrame = requestAnimationFrame(drawTrades);
    const qty = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(3)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(2)}K` : n.toLocaleString('en-US', { maximumFractionDigits: 4 }));
    // Buyers on the left and sellers on the right, best prices in the top row, each side's depth growing out from the middle.
    // Built once; each update only rewrites the text and depth that changed, so it can run on every frame.
    const ratio = el('div', 'wpp-book__ratio');
    const ratioB = el('span', 'wpp-book__ratio-b');
    const ratioS = el('span', 'wpp-book__ratio-s');
    ratio.append(ratioB, ratioS);
    const heads = el('div', 'wpp-book__heads');
    heads.append(el('span', '', `Qty (${coin})`), el('span', '', 'Buy'), el('span', '', 'Sell'), el('span', '', `Qty (${coin})`));
    type Half = { box: HTMLElement; a: HTMLElement; b: HTMLElement };
    const half = (side: 'bid' | 'ask'): Half => {
      const box = el('div', `wpp-book__half is-${side}`);
      // Bid: size then price; ask: price then size.
      const a = el('span', side === 'bid' ? 'wpp-book__sz' : 'wpp-book__px');
      const b2 = el('span', side === 'bid' ? 'wpp-book__px' : 'wpp-book__sz');
      box.append(a, b2);
      return { box, a, b: b2 };
    };
    const levels = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1081px)').matches ? BOOK_LEVELS_WIDE : BOOK_LEVELS;
    const lines = Array.from({ length: levels }, () => {
      const line = el('div', 'wpp-book__line');
      const bid = half('bid');
      const ask = half('ask');
      line.append(bid.box, ask.box);
      return { line, bid, ask };
    });
    const set = (e: HTMLElement, t: string): void => {
      if (e.textContent !== t) e.textContent = t;
    };
    const depth = (e: HTMLElement, d: number | null): void => {
      const v = `${d ?? 0}%`;
      if (e.style.getPropertyValue('--depth') !== v) e.style.setProperty('--depth', v);
    };
    // Computers: a vertical ladder. Sellers above (the best price nearest the middle), the live price in the middle, buyers below;
    // each row shows price, size and the running total, with a depth bar from the right that grows with the total.
    const ladder = levels === BOOK_LEVELS_WIDE;
    type Rung = { row: HTMLElement; px: HTMLElement; sz: HTMLElement; tot: HTMLElement };
    const rung = (side: 'bid' | 'ask'): Rung => {
      const row = el('div', `wpp-lad__row is-${side}`);
      const px = el('span', 'wpp-lad__px');
      const sz = el('span', 'wpp-lad__sz');
      const tot = el('span', 'wpp-lad__tot');
      row.append(px, sz, tot);
      return { row, px, sz, tot };
    };
    const askRungs = ladder ? Array.from({ length: levels }, () => rung('ask')) : [];
    const bidRungs = ladder ? Array.from({ length: levels }, () => rung('bid')) : [];
    const ladHeads = el('div', 'wpp-lad__heads');
    ladHeads.append(el('span', '', 'Price (USD)'), el('span', '', `Size (${coin})`), el('span', '', `Total (${coin})`));
    const askBox = el('div', 'wpp-lad__side is-ask');
    const bidBox = el('div', 'wpp-lad__side is-bid');
    askRungs.forEach((r) => askBox.prepend(r.row));
    bidRungs.forEach((r) => bidBox.append(r.row));
    const mid = el('div', 'wpp-lad__mid');
    const midPx = el('strong', 'wpp-lad__last');
    const midSpread = el('span', 'wpp-lad__spread');
    mid.append(midPx, midSpread);
    let lastMid: number | null = null;
    const drawLadder = (b: PerpBook): void => {
      const v = ladderView(b, levels);
      if (!built) {
        bookBody.classList.add('is-ladder');
        bookBody.replaceChildren(ladHeads, askBox, mid, bidBox, ratio);
        built = true;
      }
      const fill = (rs: Rung[], ls: LadderLevel[]): void =>
        rs.forEach((r, i) => {
          const l = ls[i];
          r.row.classList.toggle('is-empty', !l);
          set(r.px, l ? formatPrice(l.px) : '');
          set(r.sz, l ? qty(l.sz) : '');
          set(r.tot, l ? qty(l.total) : '');
          depth(r.row, l?.depth ?? 0);
        });
      fill(askRungs, v.asks);
      fill(bidRungs, v.bids);
      const m = b.bids[0] && b.asks[0] ? (b.bids[0].px + b.asks[0].px) / 2 : null;
      if (m !== null) {
        const dir = lastMid === null || m === lastMid ? mid.dataset.dir ?? 'flat' : m > lastMid ? 'up' : 'down';
        mid.dataset.dir = dir;
        set(midPx, `${dir === 'up' ? '↑' : dir === 'down' ? '↓' : ''}${formatPrice(m)}`);
        lastMid = m;
      }
      set(midSpread, v.spread !== null ? `Spread ${formatPrice(v.spread)}${v.spreadPct !== null ? ` · ${v.spreadPct.toFixed(3)}%` : ''}` : '');
      ratio.style.setProperty('--buy', `${v.buyPct}%`);
      set(ratioB, `B ${v.buyPct}%`);
      set(ratioS, `${100 - v.buyPct}% S`);
      bestBid = b.bids[0]?.px ?? bestBid;
      bestAsk = b.asks[0]?.px ?? bestAsk;
      drawPrices();
    };
    let built = false;
    const drawBook = (b: PerpBook): void => {
      if (b !== keptBooks.get(coin)?.book) {
        live = true;
        keptBooks.set(coin, { at: Date.now(), book: b });
      }
      if (ladder) return drawLadder(b);
      const v = bookView(b, levels);
      if (!built) {
        bookBody.replaceChildren(ratio, heads, ...lines.map((l) => l.line));
        built = true;
      }
      ratio.style.setProperty('--buy', `${v.buyPct}%`);
      set(ratioB, `B ${v.buyPct}%`);
      set(ratioS, `${100 - v.buyPct}% S`);
      lines.forEach((l, i) => {
        const r = v.rows[i];
        l.line.hidden = !r;
        set(l.bid.a, r?.bid ? qty(r.bid.sz) : '');
        set(l.bid.b, r?.bid ? formatPrice(r.bid.px) : '');
        depth(l.bid.box, r?.bid?.depth ?? null);
        set(l.ask.a, r?.ask ? formatPrice(r.ask.px) : '');
        set(l.ask.b, r?.ask ? qty(r.ask.sz) : '');
        depth(l.ask.box, r?.ask?.depth ?? null);
      });
      bestBid = b.bids[0]?.px ?? bestBid;
      bestAsk = b.asks[0]?.px ?? bestAsk;
      drawPrices();
    };
    // A market opened again in this visit shows its last book at once (owner 2026-12-25); the live one replaces it within a moment.
    const kept = keptBooks.get(coin);
    let live = false;
    if (kept && Date.now() - kept.at < 120_000) drawBook(kept.book);
    else bookBody.append(listSkeleton(6, 'Loading the order book'));
    void client.book(coin, ctl.signal).then((b) => b && !live && drawBook(b), () => undefined);
    // Every update from Hyperliquid is shown: the newest book is drawn on the next screen frame (several arriving within one frame are
    // drawn once, as the last). Nothing is dropped, so the book never sits on an old picture after a burst.
    let pendingBook: PerpBook | null = null;
    let frame = 0;
    stops.push(
      stream.onBook(coin, (b) => {
        pendingBook = b;
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const next = pendingBook;
          pendingBook = null;
          if (next) drawBook(next);
        });
      }),
      () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      },
    );

    // Long and Short float over the page above the bottom bar, each with the price it would fill at (best ask, best bid).
    const trade = el('div', 'wpp-detail__trade');
    const long = el('button', 'wpp-detail__long');
    const short = el('button', 'wpp-detail__short');
    const longPx = el('strong', '', '–');
    const shortPx = el('strong', '', '–');
    long.append(el('span', '', 'Long'), longPx);
    // Quantity, between Long and Short: an amount of the coin, carried into the order ticket.
    const qtyBox = el('label', 'wpp-detail__qty');
    const qtyIn = el('input');
    qtyIn.inputMode = 'decimal';
    qtyIn.autocomplete = 'off';
    qtyIn.placeholder = coin;
    qtyIn.setAttribute('aria-label', `Quantity in ${coin}`);
    qtyBox.append(el('span', '', 'Quantity'), qtyIn);
    const quantity = (): number | null => {
      const n = Number(qtyIn.value.replace(/[^0-9.]/g, ''));
      return qtyIn.value.trim() && Number.isFinite(n) && n > 0 ? n : null;
    };
    short.append(el('span', '', 'Short'), shortPx);
    const drawPrices = (): void => {
      longPx.textContent = bestAsk === null ? '–' : formatPrice(bestAsk);
      shortPx.textContent = bestBid === null ? '–' : formatPrice(bestBid);
    };
    long.type = 'button';
    short.type = 'button';
    // Phase 3/4: the buttons open the order ticket where trading is allowed (tradingMode) and a wallet is connected; otherwise they say why not.
    const note = el('p', 'wpp-detail__note');
    const account = (): string | null => o.evmAccount?.() ?? null;
    const mode = tradingMode(account());
    if (mode === 'off') {
      long.disabled = true;
      short.disabled = true;
      note.textContent = 'Trading opens soon. These are live prices; nothing here places an order yet.';
    } else {
      note.textContent = mode === 'testnet' ? 'Test network: play money.' : '';
      const openSide = (isLong: boolean): void => {
        const a = account();
        const provider = evmProvider();
        if (!a || !provider || !m) {
          // Said in a sheet, not in a line below the buttons that a phone shows off the screen (taps looked dead).
          // Signed in by email: its Ethereum account is the perps account, connected without asking again.
          if (emailLogin()?.connectEvm?.()) {
            note.textContent = 'Connecting your email wallet…';
            waitForAccount(() => !!account(), () => openSide(isLong));
            return;
          }
          void import('./walletInsights').then((i) => i.openInsight({ label: isLong ? 'Long' : 'Short', el: connectSheet(() => !!account(), () => openSide(isLong)) }));
          return;
        }
        void import('./walletPerpsTrade').then((t) =>
          t.openTicket({ market: m, mid: () => markNow ?? m.markPx, long: isLong, mode, account: a, provider, available: acct.available(), quantity: quantity(), onDone: () => acct.refresh(), positionLeverage: posLev(m.coin) }),
        );
      };
      long.addEventListener('click', () => openSide(true));
      short.addEventListener('click', () => openSide(false));
      if (pendingSide !== null && !isDeskPerps()) openSide(pendingSide);
    }
    const pendingSideDesk = pendingSide;
    pendingSide = null;
    const bar = el('div', 'wpp-detail__bar');
    bar.append(long, qtyBox, short);
    trade.append(bar, note);

    // The person's own position in this market, kept live.
    const mine = el('section', 'wpp-mine');
    let markNow: number | null = m?.midPx ?? m?.markPx ?? null;
    // Phones: the figures are redrawn with the price; the buttons (Edit TP / SL, Close position, as on computers) only when the position
    // itself changes, so a take profit being typed is not wiped by the next price tick.
    const mineFigures = el('div');
    const mineActions = el('div');
    let actionsFor = '';
    const drawMine = (): void => {
      const p = acct.positionFor(coin);
      mine.hidden = !p;
      if (!p) {
        mine.replaceChildren();
        actionsFor = '';
        return;
      }
      mineFigures.replaceChildren(phonePositionCard(p, markNow));
      const a = account();
      const ex = acct.exitsFor(coin);
      const key = a && a.toLowerCase() === acct.address()?.toLowerCase() ? `${p.size}|${ex.tp?.oid ?? ''}|${ex.tp?.trigger?.px ?? ''}|${ex.sl?.oid ?? ''}|${ex.sl?.trigger?.px ?? ''}` : '';
      if (key !== actionsFor && !mineActions.contains(document.activeElement)) {
        actionsFor = key;
        const box = key ? positionActions(p) : null;
        mineActions.replaceChildren(...(box ? [box] : []));
      }
      if (mine.firstChild !== mineFigures) mine.replaceChildren(mineFigures, mineActions);
    };
    drawMine();
    let mineQueued = false;
    acct.onChange(() => detail?.coin === coin && drawMine());
    stops.push(
      stream.onPrice(coin, (p) => {
        markNow = p;
        // Your position's figures are redrawn at most ten times a second.
        if (mine.hidden || mineQueued) return;
        mineQueued = true;
        setTimeout(() => {
          mineQueued = false;
          drawMine();
        }, 100);
      }),
    );

    if (!m) {
      detailView.append(top, el('p', 'wpp__empty', markets === null ? 'Loading the market…' : `${coin} is not a perp market.`));
      return;
    }
    if (!isDeskPerps()) {
      detailView.classList.remove('is-desk');
      // Phones: the price sits on the coin's line, on the right (owner, 2026-12-11).
      top.append(head);
      // Room for the price: the coin alone ("DOGE"), not "DOGE-USD".
      if (line.firstElementChild) line.firstElementChild.textContent = coin;
      detailView.append(top, mine, tfs, chartHost, stats, bookBox, trade);
      return;
    }
    // Computer screen, laid out like an exchange: the market's numbers across the top, then the chart, the order book and the order
    // form side by side, and the account (positions, open orders, trades) underneath.
    detailView.classList.add('is-desk');
    const funding = el('div');
    const fundingDd = el('dd', 'wpd-countdown');
    funding.append(el('dt', '', 'Next funding'), fundingDd);
    const tick = (): void => {
      const left = 3_600_000 - (Date.now() % 3_600_000);
      const mm = Math.floor(left / 60_000);
      const ss = Math.floor((left % 60_000) / 1000);
      fundingDd.textContent = `00:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    };
    tick();
    const clockId = setInterval(tick, 1000);
    stops.push(() => clearInterval(clockId));
    stats.append(funding);
    const barTop = el('header', 'wpd-bar');
    barTop.append(top, head, stats);
    const chartCol = el('section', 'wpd-chart');
    chartCol.append(chartHost);
    const panel = el('aside', 'wpd-order');
    const bottom = el('section', 'wpd-bottom');
    // Positions, orders and history live in the account below; the separate position card is not shown on computers.
    bottom.append(acct.el);
    const grid = el('div', 'wpd-grid');
    grid.append(barTop, chartCol, bookBox, panel, bottom);
    // Wide screens: every market down the left, searchable and sorted, so another one is a click away (the CSS shows it from 1440px).
    if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1200px)').matches) {
      grid.classList.add('has-rail');
      const rail = el('nav', 'wpd-rail');
      rail.setAttribute('aria-label', 'Markets');
      const find = el('input', 'wpd-rail__find');
      find.type = 'search';
      find.placeholder = 'Search markets';
      find.setAttribute('aria-label', 'Search markets');
      const tabs = el('div', 'wpd-rail__tabs');
      type RailSort = 'volume' | 'gainers' | 'losers';
      let sortBy: RailSort = 'volume';
      const tabBtns = (['volume', 'gainers', 'losers'] as const).map((k) => {
        const b = el('button', 'wpd-rail__tab', k === 'volume' ? 'Volume' : k === 'gainers' ? 'Gainers' : 'Losers');
        b.type = 'button';
        b.addEventListener('click', () => {
          sortBy = k;
          drawRail();
        });
        return b;
      });
      tabs.append(...tabBtns);
      const list = el('div', 'wpd-rail__list');
      const drawRail = (): void => {
        tabBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((['volume', 'gainers', 'losers'] as const)[i] === sortBy)));
        const q = find.value.trim().toUpperCase();
        const rows = (markets ?? [])
          .filter((x) => !q || x.coin.toUpperCase().includes(q))
          .sort((a, b) => (sortBy === 'volume' ? (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) : sortBy === 'gainers' ? (b.change24h ?? -1e9) - (a.change24h ?? -1e9) : (a.change24h ?? 1e9) - (b.change24h ?? 1e9)))
          .slice(0, 80);
        list.replaceChildren(
          ...rows.map((x) => {
            const a = el('a', `wpd-rail__row${x.coin === coin ? ' is-on' : ''}`);
            a.append(coinPic(x.coin, 24));
            a.setAttribute('href', `#/perps/${encodeURIComponent(x.coin)}`);
            const c = x.change24h;
            const name = el('span', 'wpd-rail__name');
            name.append(el('strong', '', x.coin), el('small', '', `${x.maxLeverage}x · ${compactUsd(x.volume24hUsd ?? 0)}`));
            const nums = el('span', 'wpd-rail__nums');
            nums.append(el('strong', '', formatPrice(x.midPx ?? x.markPx)), el('small', c === null ? '' : c >= 0 ? 'is-up' : 'is-down', pct(c)));
            a.append(name, nums);
            return a;
          }),
        );
      };
      find.addEventListener('input', drawRail);
      rail.append(find, tabs, list);
      grid.prepend(rail);
      drawRail();
      const railTimer = setInterval(() => {
        if (document.activeElement !== find) drawRail();
      }, 1000);
      stops.push(() => clearInterval(railTimer));
    }
    detailView.append(grid);
    // Computers: a row of markets with their price and day's change along the bottom; a click opens that market.
    if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1081px)').matches) {
      const tape = el('nav', 'wpd-tape');
      tape.setAttribute('aria-label', 'Other markets');
      const drawTape = (): void => {
        const list = (markets ?? []).slice().sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)).slice(0, 30);
        tape.replaceChildren(
          ...list.map((x) => {
            const a = el('a', `wpd-tape__item${x.coin === coin ? ' is-on' : ''}`);
            a.setAttribute('href', `#/perps/${encodeURIComponent(x.coin)}`);
            const c = x.change24h;
            a.append(el('span', 'wpd-tape__coin', x.coin), el('span', 'wpd-tape__px', formatPrice(x.midPx ?? x.markPx)), el('span', `wpd-tape__chg${c === null ? '' : c >= 0 ? ' is-up' : ' is-down'}`, pct(c)));
            return a;
          }),
        );
      };
      drawTape();
      detailView.append(tape);
      const tapeTimer = setInterval(drawTape, 1000);
      stops.push(() => clearInterval(tapeTimer));
    }
    const drawPanel = (isLong: boolean): void => {
      const a = account();
      const provider = evmProvider();
      if (mode === 'off') {
        panel.replaceChildren(el('h3', 'wpd-order__title', 'Trade'), el('p', 'wpp-detail__note', 'Trading opens soon. These are live prices; nothing here places an order yet.'));
        return;
      }
      if (!a || !provider) {
        panel.replaceChildren(el('h3', 'wpd-order__title', 'Trade'), connectSheet(() => !!account(), () => drawPanel(isLong)));
        return;
      }
      void import('./walletPerpsTrade').then((t) => {
        if (ctl.signal.aborted) return;
        t.openTicket({ market: m, mid: () => markNow ?? m.markPx, long: isLong, mode, account: a, provider, available: acct.available(), quantity: null, onDone: () => acct.refresh(), host: panel, positionLeverage: posLev(m.coin) });
      });
    };
    drawPanel(pendingSideDesk ?? true);
    // The wallet reconnects on its own after a refresh, often a moment after this page is drawn: the order panel follows it.
    let panelKey = `${account() ?? ''}|${!!evmProvider()}`;
    const panelWatch = setInterval(() => {
      const k = `${account() ?? ''}|${!!evmProvider()}`;
      if (k === panelKey) return;
      panelKey = k;
      drawPanel(pendingSideDesk ?? true);
    }, 800);
    stops.push(() => clearInterval(panelWatch));
  }

  const startLive = (): void => {
    if (!refreshTimer) refreshTimer = setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    stopMids ??= stream.onMids((mids) => {
      acct.setMids(mids);
      for (const [coin, cell] of priceCells) {
        const p = mids[coin];
        if (p !== undefined) cell.textContent = formatPrice(p);
      }
    });
  };
  const stopLive = (): void => {
    clearInterval(refreshTimer);
    refreshTimer = undefined;
    stopMids?.();
    stopMids = null;
  };

  return {
    show(hash) {
      visible = true;
      acct.setActive(true);
      const { coin } = perpsRoute(hash);
      if (!coin) {
        root.dataset.perpsView = 'home';
        startLive();
        detail?.dispose();
        void drawHome();
        return;
      }
      if (coin === 'account') {
        root.dataset.perpsView = 'list';
        startLive();
        detail?.dispose();
        drawAccount();
        return;
      }
      root.dataset.perpsView = coin ? 'detail' : 'list';
      startLive();
      // A market's page opens at once from the list kept on the device, then the fresh read updates it (owner 2026-12-24: the perps
      // trading page must load faster). Before, it waited for Hyperliquid's full market list first.
      if (markets === null)
        void import('./walletPerpsInline')
          .then((inline) => {
            if (!markets && inline.keptPerps()) markets = [...inline.keptPerps()!];
            if (markets && coin && visible) openDetail(coin);
            return load();
          })
          .then(() => coin && visible && openDetail(coin));
      if (coin) {
        if (markets !== null) openDetail(coin);
      } else {
        detail?.dispose();
        drawList();
      }
    },
    hide() {
      visible = false;
      acct.setActive(false);
      detail?.dispose();
      stopLive();
    },
  };
}
