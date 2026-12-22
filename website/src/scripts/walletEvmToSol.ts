/**
 * The trade box on a token page, rebuilt from the start (owner 2026-12-22: "as smooth as FOMO, pump.fun, Binance").
 *
 * One look, one gesture: Buy (green) or Sell (red), an amount in dollars, one-tap amounts (dollars to buy, a share of what is held to sell),
 * what you get in one line, and one big button that tells the whole story: what it will do, what it is waiting for, how long it has taken,
 * and that it is done. Which money pays and how it gets there is walletOneBalance.ts's work and is never shown as a step.
 *
 * The prices, routes and signing are the same tested code as before (walletOneBalance.ts, relayMove.ts): only the box is new.
 */
import type { HeldRow } from '../swings/balance/payWith.js';
import { browserStorage, SwapHistory } from '../swings/history.js';
import type { ChainId } from '../swings/core/types.js';
import { checkMove, formatUnits, type CheckedMove, type MoveSource } from '../swings/perps/relayMove.js';
import { CHAIN_KEY, dollarsHeld, ensureCoin, MIN_USD, moneyFor, priceBuy, relayPost, relayWait, secondLook, sendMove, SOLANA, tokenBalance, TRADE_SOURCES, type Eip1193Request, type Order, type Trader } from './walletOneBalance.js';

import { currentAssets } from './walletAssetsFeed.js';
import { friendlyBlocker } from './walletFriendly.js';

export type { Eip1193Request } from './walletOneBalance.js';

export interface ToSolOptions {
  /** Set by the token page's Buy / Sell switch: only that side, and no switch inside the box. */
  mode?: 'buy' | 'sell';
  held: readonly HeldRow[];
  /** Relay's id of the network the token is on: Solana (792703809) or an Ethereum-style chain id. Default Solana. */
  destChainId?: number;
  destName?: string;
  mint: string;
  symbol: string;
  decimals: number;
  solanaUser: string;
  evmUser: string;
  provider: Eip1193Request | null;
  /** The email / Google wallet, which signs without a pop-up. */
  silent?: boolean;
  /** Spending the money on Solana (walletOneBalance.ts Trader). */
  signSolana?: Trader['signSolana'];
  local?: Trader['local'];
  /** What Aretia's check of the token says that the person should see before buying it, or null. */
  risk?: () => string | null;
}

/** What this wallet holds of the token on its own network, in dollars (0 when none). */
export function heldTokenUsd(held: readonly HeldRow[], chainId: number, token: string): number {
  const t = token.toLowerCase();
  const row = held.find((r) => CHAIN_KEY[r.chain] === chainId && r.address?.toLowerCase() === t);
  return row && Number.isFinite(row.value) ? row.value : 0;
}

/** Dollars of a token as its units, from the dollar value of a holding of `balance` units. Null when it cannot be worked out. */
export function sellUnits(dollars: number, heldUsd: number, balance: bigint): bigint | null {
  if (!(dollars > 0) || !(heldUsd > 0) || balance <= 0n) return null;
  if (dollars >= heldUsd) return balance;
  const u = (balance * BigInt(Math.round((dollars / heldUsd) * 1e9))) / 1_000_000_000n;
  return u > 0n ? u : null;
}

/** One-tap amounts: dollars to buy; shares of the holding to sell (100 = all of it). */
export const BUY_AMOUNTS = [10, 25, 50, 100] as const;
export const SELL_SHARES = [25, 50, 75, 100] as const;

/** Seconds, as the button shows them while a trade is on its way: 0.0s … 9.9s, then whole seconds. */
export function secondsLabel(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
}

/** The short number shown for an amount of a token: never more than about 6 significant figures. */
export function tokenAmount(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return v === '' ? '0' : v;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return n.toPrecision(4).replace(/\.?0+$/, '');
}

/** Units of a token as plain decimal text, every digit kept (for a Quantity field). */
export function unitsText(v: bigint, decimals: number): string {
  const t = v.toString().padStart(decimals + 1, '0');
  return decimals === 0 ? t : `${t.slice(0, t.length - decimals)}.${t.slice(t.length - decimals)}`.replace(/\.?0+$/, '') || '0';
}
/** Plain decimal text as units of a token; null when it is not a number. */
export function textUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!m || (m[1] === '' && !m[2])) return null;
  return BigInt((m[1] || '0') + (m[2] ?? '').slice(0, decimals).padEnd(decimals, '0'));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Busy = '' | 'pricing' | 'signing' | 'moving';
/** Kept across redraws of the page (the box is rebuilt often): a trade outlives the box it was started from. */
const state = {
  mode: 'buy' as 'buy' | 'sell',
  text: '',
  /** The one-tap amount that filled the box, so it stays lit; null once the amount is typed. */
  chip: null as number | null,
  quote: null as CheckedMove | null,
  plan: null as Order[] | null,
  key: '',
  busy: '' as Busy,
  note: '',
  noteKind: '' as '' | 'bad' | 'ok',
  timer: 0,
  seq: 0,
  bal: null as bigint | null,
  balKey: '',
  pricedAt: 0,
  askedAt: 0,
  asked: '',
  /** When the button was pressed, for the running clock; and how the last trade ended, shown on the button for a moment. */
  startedAt: 0,
  done: null as null | { text: string; at: number },
};
/** Draws the box that is on screen now. */
let paint: () => void = () => undefined;
/** Prices are renewed quietly at this age, so a press always sends a fresh one. */
const FRESH_MS = 15_000;
/** ... while the person is still at it; a box left open stops asking. */
const AT_IT_MS = 180_000;
/** Older than this at the press (the tab was away): price again first. */
const STALE_MS = 25_000;
/** How long "Bought in 3.4s" stays on the button. */
const DONE_MS = 6_000;
/** Typing waits this long before asking for a price; a one-tap amount asks at once. */
const TYPE_WAIT_MS = 300;

/** Null when there is nothing to buy with, or the token cannot be sold here; the full card then shows instead. */
export function evmToSolanaPanel(o: ToSolOptions): HTMLElement | null {
  const dest = o.destChainId ?? SOLANA;
  const toSol = dest === SOLANA;
  const destName = o.destName ?? 'Solana';
  if (!o.provider) return null;
  const trader: Trader = { provider: o.provider, evmUser: o.evmUser, solUser: o.solanaUser, silent: o.silent === true, ...(o.signSolana ? { signSolana: o.signSolana } : {}), ...(o.local ? { local: o.local } : {}) };
  const money = moneyFor(o.held, dest).filter((m) => m.kind === 'relay' || (toSol ? !!o.local : !!o.signSolana));
  // A Solana token paid with Solana money alone keeps the full card, which can also spend SOL and other tokens.
  const canBuy = toSol ? money.some((m) => m.kind === 'relay') : money.length > 0;
  const home = TRADE_SOURCES.find((m) => m.chainId === dest) ?? null;
  const sellUsd = home && /^0x[0-9a-fA-F]{40}$/.test(o.mint) && o.mint.toLowerCase() !== home.usdc ? heldTokenUsd(o.held, dest, o.mint) : 0;
  const canSell = !!home && sellUsd >= MIN_USD;
  // The Buy side on a token page always shows the Buy box, even with nothing to buy with: it then says "Insufficient balance" and
  // offers Add funds, never the Sell box (owner 2026-12-22). A Solana token keeps the full card, which can also spend SOL.
  const emptyBuy = o.mode === 'buy' && !canBuy && !toSol;
  // The same for the Sell side with none of the token (owner 2026-12-22): the Sell box, saying so, never the old card.
  const emptySell = o.mode === 'sell' && !canSell && !!home && /^0x[0-9a-fA-F]{40}$/.test(o.mint);
  if (!canBuy && !canSell && !emptyBuy && !emptySell) return null;
  if (o.mode) {
    if (o.mode === 'buy' ? !canBuy && !emptyBuy : !canSell && !emptySell) return null;
    if (state.mode !== o.mode) Object.assign(state, { text: '', chip: null, quote: null, plan: null, note: '', noteKind: '' });
    state.mode = o.mode;
  }
  if (!canBuy && !emptyBuy) state.mode = 'sell';
  if (!canSell && !emptySell) state.mode = 'buy';
  const sell = state.mode === 'sell';
  const src: MoveSource | null = home;
  const dollar = home?.dollar ?? 'USDC';
  const maxUsd = Math.floor((sell ? sellUsd : money.reduce((t, x) => t + x.usd, 0)) * 100) / 100;
  // What is shown as the balance: every dollar held on every network, however small, plus this network's coin that can pay
  // (owner 2026-12-22). A buy itself still needs at least $2 in one place.
  // Perps cash counts in what is shown (owner 2026-12-22). It cannot pay inside a buy (a Hyperliquid withdrawal takes minutes), so an
  // amount that needs it asks for the Perps -> Spot move first.
  const perpsUsd = (currentAssets() ?? []).reduce((t, a) => t + (a.where === 'Perps' && a.value !== null && Number.isFinite(a.value) ? a.value : 0), 0);
  const shownRaw = dollarsHeld(o.held) + money.filter((m) => m.native).reduce((t, m) => t + m.usd, 0) + perpsUsd;
  // Cents, or up to six places under a dollar so a few cents never read as nothing.
  const shownText = shownRaw > 0 && shownRaw < 1 ? (Math.floor(shownRaw * 1e6) / 1e6).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') : (Math.floor(shownRaw * 100) / 100).toFixed(2);
  const balKey = `${dest}:${o.mint}:${o.evmUser}`;
  if (sell && state.balKey !== balKey) {
    state.balKey = balKey;
    state.bal = null;
    void tokenBalance(home!, o.mint, o.evmUser).then((b) => {
      if (state.balKey === balKey) {
        state.bal = b;
        paint();
      }
    }).catch(() => undefined);
  }

  const box = el('div', `wapp-xbuy wtb ${sell ? 'is-sell' : 'is-buy'}`);
  if (canBuy && canSell && !o.mode) {
    const tabs = el('div', 'wapp-xbuy__tabs wtb__tabs');
    tabs.setAttribute('role', 'tablist');
    for (const m of ['buy', 'sell'] as const) {
      const b = el('button', `wapp-xbuy__tab${state.mode === m ? ' is-on' : ''}`, m === 'buy' ? 'Buy' : 'Sell');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(state.mode === m));
      b.addEventListener('click', () => {
        if (state.mode === m || working()) return;
        Object.assign(state, { mode: m, text: '', chip: null, quote: null, plan: null, note: '', noteKind: '' });
        const next = evmToSolanaPanel(o);
        if (next) box.replaceWith(next);
      });
      tabs.append(b);
    }
    box.append(tabs);
  }

  // Laid out like Bybit's spot ticket (owner 2026-12-22): balance with a + to add funds, one Value field, a 0–100% slider, what you get, one button.
  const head = el('div', 'wtb__head');
  const have = el('span', 'wtb__have');
  const add = el('button', 'wtb__add', '+');
  add.type = 'button';
  add.title = 'Add funds';
  add.setAttribute('aria-label', 'Add funds');
  add.addEventListener('click', () => document.querySelector<HTMLElement>('.nav-deposit-btn, .nav-balance__deposit')?.click());
  head.append(el('span', 'wtb__label', 'Available balance'), el('span', 'wtb__have-wrap'));
  head.lastElementChild!.append(have, ...(sell ? [] : [add]));

  const field = el('label', 'wtb__field');
  const input = el('input', 'wtb__input');
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.enterKeyHint = 'go';
  input.placeholder = sell ? 'Quantity' : 'Value';
  input.setAttribute('aria-label', sell ? `Dollars of ${o.symbol} to sell` : 'Amount in dollars');
  input.value = state.text;
  const sub = el('span', 'wtb__sub');
  field.append(input, el('span', 'wtb__unit', sell ? o.symbol : 'USD'), sub);

  // A share of what there is, by dragging or a tap on one of the five stops.
  const chips = el('div', 'wtb__slide');
  const range = el('input', 'wtb__range');
  range.type = 'range';
  range.min = '0';
  range.max = '100';
  range.step = '1';
  range.setAttribute('aria-label', sell ? `Share of your ${o.symbol} to sell` : 'Share of your balance to spend');
  const marks = el('div', 'wtb__marks');
  for (const v of [0, 25, 50, 75, 100]) {
    const m = el('button', 'wtb__mark');
    m.type = 'button';
    m.style.left = `${v}%`;
    m.setAttribute('aria-label', `${v}%`);
    m.addEventListener('click', () => pick(v));
    marks.append(m);
  }
  const ends = el('div', 'wtb__ends');
  ends.append(el('span', '', '0'), el('span', 'wtb__pct'), el('span', '', '100%'));
  chips.append(marks, range, ends);
  const pick = (v: number): void => {
    if (v <= 0) return fill('', 0);
    // Selling: a share of the token held, as its quantity (Bybit's Quantity).
    if (sell) return state.bal ? fill(unitsText(v >= 100 ? state.bal : (state.bal * BigInt(v)) / 100n, o.decimals), v) : undefined;
    const all = maxUsd;
    fill(v >= 100 ? maxUsd.toFixed(2) : Math.max(0, Math.floor(all * v) / 100).toFixed(2), v);
  };
  range.addEventListener('input', () => {
    state.chip = Number(range.value);
    range.style.setProperty('--p', `${range.value}%`);
    (ends.children[1] as HTMLElement).textContent = `${range.value}%`;
  });
  range.addEventListener('change', () => pick(Number(range.value)));
  const chipButtons: { v: number; b: HTMLButtonElement }[] = [];

  const get = el('div', 'wtb__get');
  const usdRow = el('span', 'wtb__bal');
  const tokRow = el('span', 'wtb__bal');
  get.setAttribute('aria-live', 'polite');
  const go = el('button', 'wtb__go');
  go.type = 'button';
  const note = el('p', 'wtb__note');
  note.setAttribute('role', 'status');

  const working = (): boolean => state.busy === 'signing' || state.busy === 'moving';
  /** Selling: the quantity typed, in the token's units. */
  const typed = (): bigint | null => (sell ? textUnits(state.text, o.decimals) : null);
  /** The dollars of the trade: typed to buy; worked out from the quantity to sell. */
  const dollars = (): number => {
    if (!sell) return Number(state.text.replace(/[$,\s]/g, '')) || 0;
    const q = typed();
    return q && state.bal ? (Number((q * 1_000_000n) / state.bal) / 1_000_000) * sellUsd : 0;
  };
  /** What a sale takes, in the token's units. */
  const units = (): bigint | null => {
    const q = typed();
    return state.bal === null || !q || q <= 0n || q > state.bal ? null : q;
  };
  const needsPerpsNow = (): boolean => !sell && perpsUsd > 0 && dollars() <= maxUsd + perpsUsd - 1 + 0.004;
  const tooMuch = (): boolean => (sell ? (typed() ?? 0n) > (state.bal ?? 0n) && state.bal !== null : dollars() > maxUsd + 0.004);
  const keyNow = (): string => (sell ? `sell:${dest}:${o.mint}:${o.evmUser}:${units() ?? ''}` : `buy:${dest}:${o.mint}:${o.evmUser}:${dollars().toFixed(2)}`);
  const quoteNow = (): CheckedMove | null => (sell && state.key === keyNow() ? state.quote : null);
  const planNow = (): Order[] | null => (!sell && state.key === keyNow() ? state.plan : null);
  const sum = (p: readonly Order[], f: (x: Order) => bigint): bigint => p.reduce((t, x) => t + f(x), 0n);
  const costOf = (p: readonly Order[]): number | null => (p.every((x) => x.costUsd !== null) ? p.reduce((t, x) => t + (x.costUsd ?? 0), 0) : null);
  /** Why this trade is worth a second look, or null. */
  const reason = (): string | null => {
    const q = quoteNow();
    const p = planNow();
    return secondLook({ usd: dollars(), costUsd: sell ? (q?.feeUsd ?? null) : p ? costOf(p) : null, risk: sell ? null : (o.risk?.() ?? null) });
  };
  const verb = sell ? 'Sell' : 'Buy';

  const draw = (): void => {
    const d = dollars();
    const over = tooMuch();
    const q = quoteNow();
    const p = planNow();
    const ready = sell ? !!q : !!p && p.length > 0;
    // The dollars in the wallet on both sides (owner 2026-12-22): what is held of the token is shown under the amount when selling.
    have.textContent = sell ? `${state.bal === null ? '…' : tokenAmount(unitsText(state.bal, o.decimals))} ${o.symbol}` : `${shownText} USD`;
    have.classList.toggle('is-short', over && !needsPerpsNow());
    have.title = perpsUsd > 0 ? `Includes ${usd(perpsUsd)} in Perps` : '';
    // Under the amount: the token it comes to, for a sale; nothing for a buy (the line below says what it buys).
    const u = sell ? units() : null;
    sub.textContent = sell && u ? `≈ ${usd(d)}` : '';
    {
      const all = sell ? sellUsd : maxUsd;
      const pct = state.chip !== null && state.text !== '' ? state.chip : all > 0 ? Math.min(100, Math.round((d / all) * 100)) : 0;
      if (document.activeElement !== range) range.value = String(pct);
      range.style.setProperty('--p', `${range.value}%`);
      range.disabled = working() || all <= 0;
      (ends.children[1] as HTMLElement).textContent = d > 0 ? `${range.value}%` : '';
      marks.querySelectorAll<HTMLElement>('.wtb__mark').forEach((m, i) => m.classList.toggle('is-on', i * 25 <= Number(range.value)));
    }
    for (const { v, b } of chipButtons) {
      b.classList.toggle('is-on', state.chip === v && state.text !== '');
      b.disabled = working();
      b.classList.toggle('is-over', !sell && v > 0 && v > maxUsd + 0.004);
    }
    // What you get, the moment a price is read.
    get.replaceChildren();
    get.classList.toggle('is-loading', state.busy === 'pricing');
    const getK = sell ? 'Selling for' : 'Buying amount';
    if (state.busy === 'pricing') get.append(el('span', 'wtb__get-k', getK), el('span', 'wtb__get-main', 'Getting the best price…'));
    else if (q) {
      get.append(el('span', 'wtb__get-k', getK), el('span', 'wtb__get-main', `${usd(Number(formatUnits(q.expectedOut, src!.decimals, 2)))} ${dollar}`));
      if (q.feeUsd !== null) get.append(el('span', 'wtb__get-cost', `cost ${usd(q.feeUsd)}`));
    } else if (p && p.length > 0) {
      get.append(el('span', 'wtb__get-k', getK), el('span', 'wtb__get-main', `${tokenAmount(formatUnits(sum(p, (x) => x.out), o.decimals, 6))} ${o.symbol}`));
      const c = costOf(p);
      if (c !== null) get.append(el('span', 'wtb__get-cost', `cost ${usd(c)}`));
    }
    if (!get.childElementCount) get.append(el('span', 'wtb__get-k', getK), el('span', 'wtb__get-main', sell ? `0.00 ${dollar}` : `0 ${o.symbol}`));
    usdRow.textContent = `${shownText} USD`;
    tokRow.textContent = `${state.bal ? tokenAmount(unitsText(state.bal, o.decimals)) : sellUsd > 0 ? usd(sellUsd) : '0'} ${state.bal || !(sellUsd > 0) ? o.symbol : ''}`.trim();
    get.title = q
      ? `Sold for ${dollar} on ${src!.name}, to this wallet. At least $${formatUnits(q.minOut, src!.decimals, 2)}${q.feeUsd !== null ? `; the cost includes Aretia’s 0.58%` : ''}. The network fee is paid in ${src!.native}. Carried by Relay (relay.link).`
      : p
        ? `Paid from your balance: ${p.map((x) => `$${x.usd.toFixed(2)} on ${x.name}`).join(', ')}. At least ${formatUnits(sum(p, (x) => x.min), o.decimals, 4)} ${o.symbol}${costOf(p) !== null ? `; the cost includes Aretia’s 0.58%` : ''}, to your ${destName} wallet.`
        : '';

    // The button tells the whole story.
    const n = p?.reduce((t, x) => t + x.signatures, 0) ?? 1;
    const asked = ready && state.asked === keyNow();
    const since = secondsLabel(Date.now() - state.startedAt);
    const justDone = state.done && Date.now() - state.done.at < DONE_MS && !state.text;
    const short = !working() && (over || (sell ? sellUsd < MIN_USD && state.bal === 0n : maxUsd < MIN_USD));
    // More than the spot money, but within it once the Perps cash is moved.
    const needsPerps = !sell && !working() && perpsUsd > 0 && d > 0 && (over || maxUsd < MIN_USD) && d <= maxUsd + perpsUsd - 1 + 0.004;
    let label: string;
    if (state.busy === 'signing') label = o.silent ? `${sell ? 'Selling' : 'Buying'}… ${since}` : 'Confirm in your wallet…';
    else if (state.busy === 'moving') label = `${sell ? 'Selling' : 'Buying'}… ${since}`;
    else if (justDone) label = state.done!.text;
    else if (needsPerps) label = 'Move from Perps first';
    else if (short) label = 'Insufficient balance';
    else if (sell ? sellUsd < MIN_USD && state.bal === 0n : maxUsd < MIN_USD) label = 'Insufficient balance';
    else if (!(d > 0)) label = 'Enter an amount';
    else if (d < MIN_USD) label = `At least $${MIN_USD}`;
    else if (state.busy === 'pricing' || !ready) label = `${verb} ${o.symbol}`;
    else label = `${asked ? 'Yes, ' : ''}${asked ? verb.toLowerCase() : verb} ${o.symbol}${n > 1 && !o.silent ? ` · ${n} signatures` : ''}`;
    go.textContent = label;
    go.classList.toggle('is-short', short && !needsPerps);
    go.classList.toggle('is-working', working());
    go.classList.toggle('is-done', !!justDone && !working());
    go.disabled = (!ready || over || state.busy !== '') && !needsPerps;
    go.classList.toggle('is-perps', needsPerps);
    go.setAttribute('aria-busy', String(working() || state.busy === 'pricing'));

    const coin = p?.reduce((t, x) => t + x.coinUsd, 0) ?? 0;
    const used = p ? Math.round(p.reduce((t, x) => t + x.usd, 0) * 100) / 100 : 0;
    const spendsLess = p && used < d - 0.01 ? `Spends ${usd(used)}: the rest is kept for network fees or is too small to move. ` : '';
    const quiet = spendsLess + (coin > 0 && state.busy === '' ? `Keeps about ${usd(coin)} of it as ${home?.native ?? ''} for the network fee when you sell.` : '');
    const nothing = !working() && (sell ? sellUsd < MIN_USD && state.bal !== null && state.bal === 0n : maxUsd < MIN_USD);
    const perpsNote = !sell && perpsUsd > 0 && maxUsd < MIN_USD + 0.004 ? `${usd(perpsUsd)} of your balance is in Perps. Moving it to Spot takes 3–5 minutes and costs $1; then it buys at once.` : '';
    note.textContent = state.note || quiet || perpsNote || (nothing ? (sell ? `You don't own any ${o.symbol} yet. Switch to Buy to get some.` : 'Insufficient balance. Tap + above to add funds.') : '');
    const poor = !state.note && !quiet && !perpsNote && nothing;
    note.className = `wtb__note${state.note && state.noteKind ? ` is-${state.noteKind}` : poor ? ' is-bad' : ''}`;
  };

  const quoteSell = async (u: bigint): Promise<CheckedMove> =>
    checkMove(await relayPost({ action: 'sell-token', originChainId: dest, amount: u.toString(), user: o.evmUser, token: o.mint }), src!, u, o.evmUser, { chainId: dest, currency: src!.usdc, recipient: o.evmUser }, o.mint);
  const quotePlan = (): Promise<Order[]> => priceBuy(trader, o.held, dollars(), { dest, token: o.mint, symbol: o.symbol });

  /** Reads the price on screen again without blanking it. Gives the new least amount over the old one (1 = the same), or null when it was not read. */
  const renew = async (): Promise<number | null> => {
    const mine = state.seq;
    const ratio = (now: bigint, was: bigint): number => (was > 0n ? Number((now * 10_000n) / was) / 10_000 : 0);
    if (sell) {
      const u = units();
      const was = quoteNow();
      if (!u || !was) return null;
      const q = await quoteSell(u);
      if (mine !== state.seq || state.quote !== was) return null;
      state.quote = q;
      state.pricedAt = Date.now();
      return ratio(q.minOut, was.minOut);
    }
    const was = planNow();
    if (!was) return null;
    const next = await quotePlan();
    if (mine !== state.seq || state.plan !== was) return null;
    state.plan = next;
    state.pricedAt = Date.now();
    return ratio(sum(next, (x) => x.min), sum(was, (x) => x.min));
  };
  const price = (wait: number): void => {
    window.clearTimeout(state.timer);
    const mine = ++state.seq;
    Object.assign(state, { quote: null, plan: null, note: '', noteKind: '', asked: '', askedAt: Date.now(), done: null });
    const d = dollars();
    const u = sell ? units() : null;
    if (tooMuch() || d < MIN_USD || (sell && !u)) {
      state.busy = '';
      if (sell && d > 0 && state.bal === null) state.note = `Reading your ${o.symbol} balance…`;
      return draw();
    }
    state.busy = 'pricing';
    draw();
    const key = keyNow();
    state.timer = window.setTimeout(() => {
      void (sell ? quoteSell(u!).then((q) => ({ quote: q, plan: null })) : quotePlan().then((p) => ({ quote: null, plan: p })))
        .then((r) => {
          if (mine === state.seq) Object.assign(state, r, { key, pricedAt: Date.now() });
        })
        .catch((e: unknown) => {
          if (mine !== state.seq) return;
          state.note = friendlyBlocker((e instanceof Error ? e.message : 'No price right now.').replace('on this buy', sell ? 'on this sale' : 'on this buy'));
          state.noteKind = 'bad';
        })
        .finally(() => {
          if (mine !== state.seq) return;
          state.busy = '';
          paint();
        });
    }, wait);
  };
  /** Puts an amount in the box and prices it at once. */
  function fill(text: string, chip: number | null): void {
    if (working()) return;
    if (text === '' && state.text === '') return draw();
    state.text = input.value = text;
    state.chip = chip;
    price(0);
  }
  input.addEventListener('input', () => {
    if (working()) {
      input.value = state.text;
      return;
    }
    // Only a number: letters and a second point are dropped as they are typed.
    const clean = input.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
    if (clean !== input.value) input.value = clean;
    state.text = clean;
    state.chip = null;
    price(TYPE_WAIT_MS);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !go.disabled) go.click();
  });

  const plain = (v: bigint, d: number): string => {
    const s = v.toString().padStart(d + 1, '0');
    return `${s.slice(0, s.length - d)}.${s.slice(s.length - d)}`.replace(/\.?0+$/, '') || '0';
  };
  /** Kept for the history once it is done (Trades, the Assets menu's % and the chart's Entry line need it). */
  const remember = (id: string, amountIn: string, out: string): void => {
    try {
      const chain = (toSol ? 'solana' : (Object.keys(CHAIN_KEY).find((k) => CHAIN_KEY[k] === dest) ?? '')) as ChainId;
      const account = toSol ? o.solanaUser : o.evmUser;
      const usdc = toSol ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : home!.usdc;
      if (!chain || !account) return;
      new SwapHistory(browserStorage()).save({ id: `relay:${id}`, at: Date.now(), account, chain, provider: 'relay', fromSymbol: sell ? o.symbol : dollar, toSymbol: sell ? dollar : o.symbol, amountIn, expectedOut: out, txId: /^0x/.test(id) ? id : null, status: 'confirmed', fromAddress: sell ? o.mint : usdc, toAddress: sell ? usdc : o.mint });
    } catch {
      // the history is a nicety
    }
  };
  const readAgain = (): void => {
    window.dispatchEvent(new Event('aretia:holdings-refresh'));
    // Once more a moment later: the node that is read can be a few seconds behind.
    window.setTimeout(() => window.dispatchEvent(new Event('aretia:holdings-refresh')), 4_000);
  };
  const say = (text: string): void => {
    state.busy = 'signing';
    state.note = text;
    state.noteKind = '';
    paint();
  };
  const moved = 'The price has moved. Check the new amount, then press again. Nothing was sent.';

  /** Gives what was got, for the button: "14.9 POWER". */
  const doSell = async (): Promise<string> => {
    const shown = quoteNow()!;
    // The token's network has to be paid in its own coin; if there is none, a little is found for it (walletOneBalance.ts).
    await ensureCoin(trader, dest, moneyFor(o.held, dest), say, false, o.mint);
    if (Date.now() - state.pricedAt > STALE_MS) {
      const change = await renew();
      if (change === null || change < 0.99) throw new Error(moved);
    }
    const q = state.quote ?? shown;
    const sold = plain(units() ?? 0n, o.decimals);
    const id = await sendMove(trader, q, src!, say, 'sale');
    state.busy = 'moving';
    state.note = '';
    paint();
    const why = await relayWait(id, `The sale did not go through, so you still have your ${o.symbol}.`);
    if (why) throw new Error(why);
    remember(id, sold, plain(q.expectedOut, src!.decimals));
    return `${usd(Number(formatUnits(q.expectedOut, src!.decimals, 2)))} ${dollar}`;
  };

  const doBuy = async (): Promise<string> => {
    if (Date.now() - state.pricedAt > STALE_MS) {
      const change = await renew();
      if (change === null || change < 0.99) throw new Error(moved);
    }
    let plan = planNow()!;
    const waits: Promise<{ order: Order; why: string | null }>[] = [];
    const problems: string[] = [];
    for (let i = 0; i < plan.length; i++) {
      let x = plan[i]!;
      try {
        // A later part is priced again when the first ones took a while to sign: its price may have run out.
        if (i > 0 && Date.now() - state.pricedAt > STALE_MS) {
          const fresh = (await quotePlan())[i];
          if (!fresh || fresh.name !== x.name || fresh.min < (x.min * 97n) / 100n) throw new Error(`The price moved, so the part from ${x.name} was not sent.`);
          x = fresh;
          plan = plan.map((y, k) => (k === i ? fresh : y));
        }
        const wait = await x.send(say);
        const order = x;
        waits.push(wait().then((why) => ({ order, why })));
      } catch (e) {
        const m = e instanceof Error ? e.message : 'Something went wrong.';
        if (waits.length === 0) throw e;
        problems.push(/reject|denied|cancel/i.test(m) ? `The part from ${x.name} was cancelled.` : m);
        break;
      }
    }
    state.busy = 'moving';
    state.note = '';
    paint();
    const ends = await Promise.all(waits);
    const done = ends.filter((x) => x.why === null).map((x) => x.order);
    for (const x of ends) if (x.why) problems.push(x.why);
    if (done.length > 0) remember(done[0]!.id, String(Math.round(done.reduce((t, x) => t + x.usd - x.coinUsd, 0) * 100) / 100), plain(sum(done, (x) => x.out), o.decimals));
    if (problems.length > 0) throw new Error(`${done.length > 0 ? 'Part of your order went through. ' : ''}${problems.join(' ')}`);
    return `${tokenAmount(formatUnits(sum(done, (x) => x.out), o.decimals, 6))} ${o.symbol}`;
  };

  // The running clock on the button while a trade is on its way.
  let tick = 0;
  const clock = (on: boolean): void => {
    window.clearInterval(tick);
    if (on) tick = window.setInterval(() => (box.isConnected && working() ? draw() : window.clearInterval(tick)), 100);
  };

  go.addEventListener('click', () => {
    // Opens the Perps -> Spot move (the top bar's), then the buy can go once the money has arrived.
    if (go.classList.contains('is-perps')) {
      try {
        sessionStorage.setItem('aretia:open-perp-funds', 'withdraw');
      } catch {
        // private mode: Perps still opens
      }
      location.hash = '#/perps';
      return;
    }
    if (state.busy !== '' || (sell ? !quoteNow() : !planNow())) return;
    // Ordinary trades go at once; a large, costly or risky one says why first and goes on the second press.
    const why = reason();
    if (why && state.asked !== keyNow()) {
      state.asked = keyNow();
      state.note = `${why} Press again to go ahead.`;
      state.noteKind = 'bad';
      return draw();
    }
    state.startedAt = Date.now();
    say('');
    clock(true);
    void (sell ? doSell() : doBuy())
      .then((got) => {
        const took = secondsLabel(Date.now() - state.startedAt);
        state.done = { text: `✓ ${sell ? 'Sold for' : 'Bought'} ${got} · ${took}`, at: Date.now() };
        state.note = sell ? `Done. The ${dollar} is in your balance.` : `Done. ${o.symbol} is in your balance.`;
        state.noteKind = 'ok';
        Object.assign(state, { text: '', chip: null, quote: null, plan: null, balKey: '' });
        window.setTimeout(() => paint(), DONE_MS + 50);
      })
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : '';
        state.note = /user rejected|denied|cancelled by|user cancel/i.test(m) ? 'Cancelled. Nothing more was sent.' : m ? friendlyBlocker(m) : 'Something went wrong. Check your wallet before trying again.';
        state.noteKind = 'bad';
        // What was priced may have been partly spent: the next press starts from a new price.
        Object.assign(state, { quote: null, plan: null, balKey: '' });
      })
      .finally(() => {
        clock(false);
        state.busy = '';
        state.asked = '';
        paint();
        readAgain();
      });
  });

  paint = () => {
    if (input.value !== state.text && document.activeElement !== input) input.value = state.text;
    draw();
    if (working()) clock(true);
  };
  draw();
  if (working()) clock(true);
  // A sale needs the token balance, read from the network: price again once it is in.
  if (sell && state.bal === null) {
    const wait = (n: number): void => {
      if (box.isConnected && state.bal !== null) return working() ? undefined : price(0);
      if (n < 48) window.setTimeout(() => wait(n + 1), 250);
    };
    wait(0);
  }
  // Quiet renewal while the box is on screen with a price; it stops with the box.
  let drawn = false;
  let missed = 0;
  let renewing = false;
  const keep = window.setInterval(() => {
    if (box.isConnected) drawn = true;
    else if (drawn || ++missed > 6) return void window.clearInterval(keep);
    if (!box.isConnected || document.hidden || renewing || state.busy !== '' || !(sell ? quoteNow() : planNow()) || Date.now() - state.pricedAt < FRESH_MS || Date.now() - state.askedAt > AT_IT_MS) return;
    renewing = true;
    void renew()
      .then(() => {
        if (state.busy === '') draw();
      })
      .catch(() => undefined)
      .finally(() => {
        renewing = false;
      });
  }, 5_000);
  // Both balances under the button, as Bybit does.
  const wallet = el('div', 'wtb__bals');
  wallet.append(el('span', 'wtb__label', 'USD balance'), usdRow, el('span', 'wtb__label', `${o.symbol} balance`), tokRow);
  box.append(head, field, chips, get, go, note, wallet);
  return box;
}
