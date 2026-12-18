/**
 * Perps phase 2: the person's own Hyperliquid account, read only. Its value, the margin free to use, open positions with their profit or
 * loss kept live from the market's price, open orders and recent trades. The account is the connected Ethereum-style wallet's address,
 * or an address the person pastes (kept on this device): Hyperliquid accounts are public, so reading one signs nothing.
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { createHlAccountClient, isHlAddress, pnlAt, type HlAccountClient, type PerpAccount, type PerpFill, type PerpOrder, type PerpPosition } from '../swings/perps/hyperliquid.js';
import { listSkeleton } from '../lib/loader';
import { deliverPerpAlerts } from './walletPerpsAlerts';

import { forgetPerpsAccount, SAVED_ADDRESS_KEY } from './walletPerpsFlag';
export { SAVED_ADDRESS_KEY };
/** How often the account is read again while it is on screen. */
export const ACCOUNT_REFRESH_MS = 10_000;

import { coinPic } from './walletPerpsPic';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const usd = (n: number): string => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const short = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
const when = (t: number): string => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The total profit or loss of the positions at the live prices (`mids`), each falling back to Hyperliquid's own figure. Pure. */
export function livePnl(positions: readonly PerpPosition[], mids: Readonly<Record<string, number>>): number {
  return positions.reduce((s, p) => s + (mids[p.coin] !== undefined ? pnlAt(p, mids[p.coin]!) : p.unrealizedPnl), 0);
}

function savedAddress(): string | null {
  try {
    const v = localStorage.getItem(SAVED_ADDRESS_KEY);
    return v && isHlAddress(v) ? v : null;
  } catch {
    return null;
  }
}

export interface AccountView {
  el: HTMLElement;
  /** Starts or stops the live reads (the page calls it when it shows or hides). */
  setActive(on: boolean): void;
  /** Live prices from the market stream, for profit and loss. */
  setMids(mids: Record<string, number>): void;
  /** The open position in one market, if any (the market page shows it). */
  positionFor(coin: string): PerpPosition | null;
  /** The take profit and stop loss orders resting on one market's position (newest of each), if any. */
  exitsFor(coin: string): { tp: PerpOrder | null; sl: PerpOrder | null };
  /** Called when the account's figures change, so a market page can redraw its position. */
  onChange(fn: () => void): void;
  /** Margin free to use, or null while unknown. */
  available(): number | null;
  /** The address being followed, if any. */
  address(): string | null;
  /** Reads the account again now (after an order). */
  refresh(): void;
}

export function accountView(o: { evmAccount: () => string | null; openMarket: (coin: string) => void; funds?: (tab: 'deposit' | 'withdraw', available: number | null, quick?: boolean) => void; instant?: (toPerp: boolean) => Promise<string>; client?: HlAccountClient; cancel?: (coin: string, oid: number) => Promise<void> | null; testnet?: boolean; alerts?: boolean; actions?: (p: PerpPosition) => HTMLElement | null }): AccountView {
  const client = o.client ?? createHlAccountClient();
  const box = el('section', 'wpp-acct');
  let account: PerpAccount | null = null;
  let orders: PerpOrder[] = [];
  let fills: PerpFill[] = [];
  let failed = false;
  let tab: 'positions' | 'orders' | 'history' = 'positions';
  let mids: Record<string, number> = {};
  let timer: ReturnType<typeof setInterval> | undefined;
  let loadedFor = '';
  let editing = false;
  const listeners = new Set<() => void>();
  // Disconnecting the wallet ends perps on this device too: the remembered account, its cached figures and this device's trading
  // keys are forgotten, so nothing keeps showing (or can trade for) the account. Open positions stay open on Hyperliquid itself.
  window.addEventListener('aretia:disconnect-evm', () => {
    forgetPerpsAccount();
    account = null;
    orders = [];
    fills = [];
    loadedFor = '';
    draw();
    for (const fn of listeners) fn();
  });

  const address = (): string | null => {
    const evm = o.evmAccount();
    if (evm && isHlAddress(evm)) {
      // Remembered, so the next visit reads this account at once instead of waiting for the wallet to reconnect.
      if (savedAddress() !== evm) {
        try {
          localStorage.setItem(SAVED_ADDRESS_KEY, evm);
        } catch {
          // not kept
        }
      }
      return evm;
    }
    return savedAddress();
  };
  // The last reading of each account is kept on the device, so the page shows it in milliseconds and then refreshes it.
  const CACHE = 'aretia:perps-acct:';
  const fromCache = (a: string): void => {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE + a.toLowerCase()) ?? 'null');
      if (c && c.account) ({ account, orders, fills } = c);
    } catch {
      // none kept
    }
  };
  const toCache = (a: string): void => {
    try {
      localStorage.setItem(CACHE + a.toLowerCase(), JSON.stringify({ account, orders, fills }));
    } catch {
      // storage full
    }
  };

  const load = async (): Promise<void> => {
    const a = address();
    if (!a) return draw();
    if (a !== loadedFor) {
      account = null;
      orders = [];
      fills = [];
      loadedFor = a;
      fromCache(a);
      draw();
    }
    try {
      const [acc, oo, ff] = await Promise.all([client.account(a), client.openOrders(a), client.fills(a)]);
      if (a !== loadedFor) return;
      account = acc;
      orders = oo;
      fills = ff;
      failed = false;
      toCache(a);
      // Phase 5: fills, take-profit or stop-loss hits and liquidation risk are told about through the bell (and the phone's shade).
      if (o.alerts !== false && acc) deliverPerpAlerts(a, o.testnet === true, acc, ff, mids);
    } catch {
      failed = account === null;
    }
    draw();
    listeners.forEach((fn) => fn());
  };

  const follow = (): HTMLElement => {
    const card = el('div', 'wpp-acct__follow');
    card.append(
      el('strong', '', 'Your perps account'),
      el('p', '', 'Connect an Ethereum-style wallet such as MetaMask or Rabby, or paste the address you trade perps with, to follow your positions here. Read only: nothing is signed.'),
    );
    const form = el('form', 'wpp-acct__form');
    const input = el('input', 'wapp__input wapp-mono');
    input.placeholder = '0x… your perps address';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = savedAddress() ?? '';
    input.setAttribute('aria-label', 'Your perps address');
    const go = el('button', 'wapp__btn wapp__btn--primary', 'Follow');
    go.type = 'submit';
    const err = el('p', 'wpp-acct__err');
    form.append(input, go);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!isHlAddress(v)) {
        err.textContent = 'That is not a valid address. It starts with 0x and has 40 more letters and numbers.';
        return;
      }
      try {
        localStorage.setItem(SAVED_ADDRESS_KEY, v);
      } catch {
        // not kept on this device, but followed for now
      }
      editing = false;
      void load();
    });
    card.append(form, err);
    return card;
  };

  function draw(): void {
    box.replaceChildren();
    const a = address();
    if (editing) {
      box.append(follow());
      return;
    }
    const head = el('div', 'wpp-acct__head');
    head.append(el('strong', '', 'Your account'), el('span', 'wpp-acct__addr', a ? short(a) : ''));
    if (!o.evmAccount()) {
      const change = el('button', 'wpp-acct__change', 'Change');
      change.type = 'button';
      change.addEventListener('click', () => {
        editing = true;
        draw();
      });
      head.append(change);
    }
    box.append(head);
    // No wallet known yet: the empty account, not a form. Add funds asks to connect.
    if (!a) account = { accountValue: 0, withdrawable: 0, marginUsed: 0, positions: [], time: 0 };
    if (!account) {
      box.append(failed ? el('p', 'wpp__empty', 'Your account did not load. Trying again shortly.') : listSkeleton(3, 'Reading your account'));
      return;
    }
    const pnl = livePnl(account.positions, mids);
    const hero = el('div', 'wpp-acct__hero');
    const pnlPill = el('span', `wpp-acct__pnl ${pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : ''}`, `${signed(pnl)} unrealised`);
    hero.append(el('span', 'wpp-acct__cap', 'Account value'), el('strong', 'wpp-acct__value', usd(account.accountValue)), pnlPill);
    const facts = el('div', 'wpp-acct__facts');
    const emptyState = (title: string, text: string, browse: boolean): HTMLElement => {
      const e = el('div', 'wpp-acct__empty');
      e.append(el('span', 'wpp-acct__empty-ico', '◎'), el('strong', '', title), el('small', '', text));
      if (browse) {
        const b = el('button', 'wpp-acct__funds is-primary', 'Browse markets');
        b.type = 'button';
        b.addEventListener('click', () => { location.hash = '#/perps'; });
        e.append(b);
      }
      return e;
    };
    const tile = (label: string, value: string): HTMLElement => {
      const t = el('div', 'wpp-acct__tile');
      t.append(el('small', '', label), el('strong', '', value));
      return t;
    };
    facts.append(tile('Available', usd(account.withdrawable)), tile('In use', usd(account.marginUsed)));
    const actions = el('div', 'wpp-acct__actions');
    // Add funds and Withdraw happen inside the app (walletPerpsFunds.ts), signed by the connected wallet.
    const avail = account.withdrawable;
    const addBtn = el('button', 'wpp-acct__funds is-primary', 'Add funds');
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => o.funds?.('deposit', avail));
    const outBtn = el('button', 'wpp-acct__funds', 'Withdraw');
    outBtn.type = 'button';
    outBtn.addEventListener('click', () => o.funds?.('withdraw', avail));
    // One click each way: everything moves, the wallet asks for its own signature.
    const toSpot = el('button', 'wpp-acct__funds wpp-acct__quick', 'Move all to Spot');
    toSpot.type = 'button';
    toSpot.title = 'Withdraw everything you can from perps to this wallet ($1 fee)';
    toSpot.disabled = !(avail > 1);
    toSpot.addEventListener('click', () => o.funds?.('withdraw', avail, true));
    const toPerps = el('button', 'wpp-acct__funds wpp-acct__quick', 'Move all to Perps');
    toPerps.type = 'button';
    toPerps.title = 'Add all the USDC in this wallet to perps';
    toPerps.addEventListener('click', () => o.funds?.('deposit', avail, true));
    if (o.funds) actions.append(addBtn, outBtn, toPerps, toSpot);
    // Instant and free, both on Hyperliquid: perps <-> Hyperliquid spot (walletPerpsSpot.ts). One tap, one signature, no fee.
    if (o.instant) {
      const said = el('p', 'wpp-acct__instant-said');
      said.setAttribute('role', 'status');
      const mk = (label: string, toPerp: boolean): HTMLButtonElement => {
        const b = el('button', 'wpp-acct__funds wpp-acct__quick', label);
        b.type = 'button';
        b.title = 'Instant, no fee: both balances are on Hyperliquid';
        b.addEventListener('click', () => {
          if (b.disabled) return;
          b.disabled = true;
          said.textContent = 'Confirm in your wallet…';
          o.instant!(toPerp)
            .then((m) => (said.textContent = m))
            .catch((e: unknown) => {
              const m = e instanceof Error ? e.message : String(e ?? '');
              said.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled. Nothing moved.' : `Not moved: ${m.slice(0, 160)}`;
            })
            .finally(() => (b.disabled = false));
        });
        return b;
      };
      actions.append(mk('Perps → HL Spot (instant, free)', false), mk('HL Spot → Perps (instant, free)', true), said);
    }
    // The live PnL updates in place (the stream below finds it by this hook).
    const sum = el('dl', 'wpp-acct__sum');
    const live = el('div', pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '');
    live.append(el('dt', '', 'Unrealised PnL'), el('dd', '', signed(pnl)));
    sum.append(live);
    sum.hidden = true;
    box.append(hero, facts);
    if (o.funds) box.append(actions);
    box.append(sum);

    const tabs = el('div', 'wpp-acct__tabs');
    tabs.setAttribute('role', 'tablist');
    for (const [id, label] of [
      ['positions', `Positions${account.positions.length ? ` ${account.positions.length}` : ''}`],
      ['orders', `Orders${orders.length ? ` ${orders.length}` : ''}`],
      ['history', 'History'],
    ] as const) {
      const b = el('button', 'wpp-acct__tab', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(tab === id));
      b.addEventListener('click', () => {
        tab = id;
        draw();
      });
      tabs.append(b);
    }
    box.append(tabs);
    const list = el('div', 'wpp-acct__list');
    if (tab === 'positions') {
      if (account.positions.length === 0) list.append(emptyState('No open positions', 'Pick a market and go long or short.', true));
      for (const p of account.positions) {
        // Each position with its own buttons (close, take profit / stop loss) under it, when trading is possible here.
        const item = el('div', 'wpp-acct__positem');
        item.append(positionRow(p, mids[p.coin] ?? null, () => o.openMarket(p.coin)));
        const act = o.actions?.(p);
        if (act) item.append(act);
        list.append(item);
      }
    } else if (tab === 'orders') {
      if (orders.length === 0) list.append(emptyState('No open orders', 'Limit, take-profit and stop orders wait here.', false));
      for (const r of orders) {
        const row = el('div', 'wpp-acct__row');
        row.append(coinPic(r.coin, 36));
        const left = el('div', 'wpp-acct__l');
        const kind = r.trigger ? `${r.type} at ${formatPrice(r.trigger.px)}` : `${r.side === 'buy' ? 'Buy' : 'Sell'} ${r.type.toLowerCase()}`;
        left.append(el('strong', '', r.coin), el('small', '', `${kind}${r.reduceOnly ? ' · reduce only' : ''}`));
        const right = el('div', 'wpp-acct__r');
        right.append(el('strong', r.side === 'buy' ? 'is-up' : 'is-down', `${r.size} @ ${formatPrice(r.limitPx)}`), el('small', '', when(r.time)));
        row.append(left, right);
        // Where trading is on for this account, an open order can be cancelled from here.
        if (o.cancel && a && o.evmAccount()?.toLowerCase() === a.toLowerCase()) {
          const x = el('button', 'wpp-acct__cancel', 'Cancel');
          x.type = 'button';
          x.addEventListener('click', () => {
            const p = o.cancel?.(r.coin, r.oid);
            if (!p) return;
            x.disabled = true;
            x.textContent = 'Cancelling…';
            void p
              .then(() => {
                // Gone from the list at once; the account is read again to confirm.
                orders = orders.filter((y) => y.oid !== r.oid);
                row.remove();
                void load();
              })
              .catch((e: unknown) => {
                x.disabled = false;
                x.textContent = 'Try again';
                const why = e instanceof Error ? e.message : '';
                // Its own line under the order (inside the row it was squeezed out of sight); the full error goes to the console too.
                console.warn('[perps] cancel failed', e);
                let note = row.nextElementSibling;
                if (!note?.classList.contains('wpp-acct__cancelnote')) {
                  note = el('p', 'wpp-acct__cancelnote');
                  row.after(note);
                }
                note.textContent = /never placed|already canceled|filled/i.test(why) ? 'This order already filled or was cancelled.' : /enable trading|not enabled/i.test(why) ? 'Enable trading on this device first (open Long or Short once).' : `Not cancelled: ${why.slice(0, 140) || 'no answer from the perps market.'}`;
                if (/never placed|already canceled|filled/i.test(why)) void load();
              });
          });
          row.append(x);
        }
        list.append(row);
      }
    } else {
      if (fills.length === 0) list.append(emptyState('No trades yet', 'Your filled trades show up here.', false));
      for (const f of fills.slice(0, 50)) {
        const row = el('div', 'wpp-acct__row');
        row.append(coinPic(f.coin, 36));
        const left = el('div', 'wpp-acct__l');
        left.append(el('strong', '', `${f.dir || (f.side === 'buy' ? 'Buy' : 'Sell')} ${f.coin}`), el('small', '', `${f.size} @ ${formatPrice(f.px)} · fee ${usd(f.fee)}`));
        const right = el('div', 'wpp-acct__r');
        right.append(el('strong', f.closedPnl > 0 ? 'is-up' : f.closedPnl < 0 ? 'is-down' : '', f.closedPnl === 0 ? '' : signed(f.closedPnl)), el('small', '', when(f.time)));
        row.append(left, right);
        list.append(row);
      }
    }
    box.append(list);
  }

  return {
    el: box,
    setActive(on) {
      clearInterval(timer);
      timer = undefined;
      if (!on) return;
      void load();
      timer = setInterval(() => { if (!document.hidden) void load(); }, ACCOUNT_REFRESH_MS);
    },
    setMids(m) {
      mids = { ...mids, ...m };
      // Only the figures that follow the price are redrawn, not the whole account.
      const pnlCell = box.querySelector('.wpp-acct__sum > div:last-child dd');
      if (account && pnlCell) {
        const pnl = livePnl(account.positions, mids);
        pnlCell.textContent = signed(pnl);
        pnlCell.parentElement!.className = pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '';
        const pill = box.querySelector('.wpp-acct__pnl');
        if (pill) {
          pill.textContent = `${signed(pnl)} unrealised`;
          pill.className = `wpp-acct__pnl ${pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : ''}`;
        }
      }
      if (tab === 'positions' && account) {
        box.querySelectorAll<HTMLElement>('[data-pos-coin]').forEach((r) => {
          const p = account!.positions.find((x) => x.coin === r.dataset.posCoin);
          if (p) r.replaceWith(positionRow(p, mids[p.coin] ?? null, () => o.openMarket(p.coin)));
        });
      }
    },
    positionFor: (coin) => account?.positions.find((p) => p.coin === coin) ?? null,
    exitsFor: (coin) => {
      const mine = orders.filter((x) => x.coin === coin && x.trigger);
      return { tp: mine.find((x) => /take profit/i.test(x.type)) ?? null, sl: mine.find((x) => /stop/i.test(x.type)) ?? null };
    },
    onChange: (fn) => void listeners.add(fn),
    available: () => account?.withdrawable ?? null,
    address: () => address(),
    refresh: () => void load(),
  };
}

/** One open position: market, side and leverage, size; the live profit or loss and its return; entry, mark and liquidation prices. */
export function positionRow(p: PerpPosition, mark: number | null, open?: () => void): HTMLElement {
  const row = el(open ? 'button' : 'div', 'wpp-acct__row wpp-pos');
  row.dataset.posCoin = p.coin;
  if (row instanceof HTMLButtonElement) {
    row.type = 'button';
    row.addEventListener('click', open!);
  }
  const pnl = mark !== null ? pnlAt(p, mark) : p.unrealizedPnl;
  const roe = p.marginUsed > 0 ? (pnl / p.marginUsed) * 100 : p.roePct;
  const left = el('div', 'wpp-acct__l');
  const line = el('span', 'wpp-row__line');
  line.append(el('strong', '', p.coin), el('span', `wpp-pos__side is-${p.side}`, `${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage.value}x`));
  left.append(line, el('small', '', `${Math.abs(p.size)} ${p.coin} · ${compactUsd(Math.abs(p.size) * (mark ?? p.entryPx))}`));
  const right = el('div', 'wpp-acct__r');
  right.append(el('strong', pnl > 0 ? 'is-up' : pnl < 0 ? 'is-down' : '', signed(pnl)), el('small', '', roe === null ? '' : `${roe >= 0 ? '+' : ''}${roe.toFixed(2)}%`));
  const prices = el('div', 'wpp-pos__prices');
  prices.append(
    el('span', '', `Entry ${formatPrice(p.entryPx)}`),
    el('span', '', `Mark ${mark === null ? '–' : formatPrice(mark)}`),
    el('span', p.liquidationPx !== null ? 'is-liq' : '', `Liq. ${p.liquidationPx === null ? '–' : formatPrice(p.liquidationPx)}`),
  );
  row.append(coinPic(p.coin, 36), left, right, prices);
  return row;
}
