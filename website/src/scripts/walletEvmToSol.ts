/**
 * The one-box Buy / Sell card (owner 2026-12-18; one balance 2026-12-21): a dollar amount, what you get, one button. Buy spends every dollar
 * coin the person holds, on whatever network it is; which money pays, and how it gets there, is walletOneBalance.ts's work and is never shown
 * as a step. Sell turns the token into USDC on its own network (Ethereum-style networks; a Solana token sells in the full card).
 */
import type { HeldRow } from '../swings/balance/payWith.js';
import { browserStorage, SwapHistory } from '../swings/history.js';
import type { ChainId } from '../swings/core/types.js';
import { checkMove, formatUnits, type CheckedMove, type MoveSource } from '../swings/perps/relayMove.js';
import { CHAIN_KEY, ensureCoin, MIN_USD, moneyFor, priceBuy, relayPost, relayWait, secondLook, sendMove, SOLANA, tokenBalance, TRADE_SOURCES, type Eip1193Request, type Order, type Trader } from './walletOneBalance.js';

export type { Eip1193Request } from './walletOneBalance.js';

export interface ToSolOptions {
  /** Set by the token page's Buy / Sell buttons: only that side, and no tabs inside the box. */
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

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

/** Kept across redraws of the swap card (it is rebuilt often). `asked` is the trade the person has been shown a reason to look at again. */
const state = { mode: 'buy' as 'buy' | 'sell', text: '', quote: null as CheckedMove | null, plan: null as Order[] | null, key: '', busy: '' as '' | 'pricing' | 'signing' | 'moving', note: '', timer: 0, seq: 0, bal: null as bigint | null, balKey: '', pricedAt: 0, askedAt: 0, asked: '' };
/** Draws the box that is on screen now: a trade outlives the box it was started from. */
let paint: () => void = () => undefined;
/** Prices are renewed quietly at this age, so a press always sends a fresh one. */
const FRESH_MS = 15_000;
/** ... while the person is still at it; a box left open stops asking. */
const AT_IT_MS = 180_000;
/** Older than this at the press (the tab was away): price again first. */
const STALE_MS = 25_000;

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
  if (!canBuy && !canSell) return null;
  // The token page's own Buy / Sell buttons choose the side; null when that side cannot be done here, so the full card shows instead.
  if (o.mode) {
    if (o.mode === 'buy' ? !canBuy : !canSell) return null;
    state.mode = o.mode;
  }
  if (!canBuy) state.mode = 'sell';
  if (!canSell) state.mode = 'buy';
  const sell = state.mode === 'sell';
  const src: MoveSource | null = home;
  const dollar = home?.dollar ?? 'USDC';
  const maxUsd = Math.floor((sell ? sellUsd : money.reduce((t, x) => t + x.usd, 0)) * 100) / 100;
  const balKey = `${dest}:${o.mint}:${o.evmUser}`;
  if (sell && state.balKey !== balKey) {
    state.balKey = balKey;
    state.bal = null;
    void tokenBalance(home!, o.mint, o.evmUser).then((b) => {
      if (state.balKey === balKey) state.bal = b;
    }).catch(() => undefined);
  }
  const box = el('div', 'wapp-xbuy');
  if (canBuy && canSell && !o.mode) {
    const tabs = el('div', 'wapp-xbuy__tabs');
    tabs.setAttribute('role', 'tablist');
    for (const m of ['buy', 'sell'] as const) {
      const b = el('button', `wapp-xbuy__tab${state.mode === m ? ' is-on' : ''}`, m === 'buy' ? 'Buy' : 'Sell');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(state.mode === m));
      b.addEventListener('click', () => {
        if (state.mode === m || state.busy) return;
        Object.assign(state, { mode: m, text: '', quote: null, plan: null, note: '' });
        const next = evmToSolanaPanel(o);
        if (next) box.replaceWith(next);
      });
      tabs.append(b);
    }
    box.append(tabs);
  }
  // Short (owner 2026-12-18): only what you get. Where the money comes from and the cost are in the tooltip.
  const amount = el('label', 'wapp-xbuy__amount');
  const input = el('input', 'wapp-xbuy__input');
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.placeholder = '0';
  input.setAttribute('aria-label', sell ? `Dollars of ${o.symbol} to sell` : 'Amount in dollars');
  input.value = state.text;
  const max = el('button', 'wapp__chip wapp__chip--btn', `Max $${maxUsd.toFixed(2)}`);
  max.type = 'button';
  amount.append(el('span', '', '$'), input, max);
  // Round amounts, one tap each (a buy only): what is held decides which are offered.
  const quick = el('div', 'wapp__swap-shares');
  quick.setAttribute('role', 'group');
  quick.setAttribute('aria-label', 'Fill in a round amount');
  for (const d of sell ? [] : [10, 25, 50, 100, 250]) {
    // Always the same round amounts (owner 2026-12-21, like FOMO): one more than is held says "Insufficient balance" on the button.
    if (quick.childElementCount >= 4) continue;
    const b = el('button', 'wapp__chip wapp__chip--btn', `$${d}`);
    b.type = 'button';
    b.addEventListener('click', () => fill(String(d)));
    quick.append(b);
  }
  const get = el('p', 'wapp-xbuy__get');
  const go = el('button', 'wapp__btn wapp__btn--primary wapp-xbuy__go');
  go.type = 'button';
  const note = el('p', 'wapp-xbuy__note');
  note.setAttribute('role', 'status');

  const working = (): boolean => state.busy === 'signing' || state.busy === 'moving';
  const dollars = (): number => Number(state.text.replace(/[$,\s]/g, '')) || 0;
  /** What a sale takes, in the token's units (Max sells the whole balance). */
  const units = (): bigint | null => (state.bal === null || !(dollars() > 0) ? null : sellUnits(dollars() >= maxUsd ? sellUsd : dollars(), sellUsd, state.bal));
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

  const draw = (): void => {
    const over = dollars() > maxUsd + 0.004;
    const q = quoteNow();
    const p = planNow();
    const ready = sell ? !!q : !!p && p.length > 0;
    get.textContent = over
      ? `You have $${maxUsd.toFixed(2)}`
      : state.busy === 'pricing'
        ? 'Getting the price…'
        : q
          ? `You get ≈ $${formatUnits(q.expectedOut, src!.decimals, 2)} ${dollar}`
          : p
            ? `You get ≈ ${formatUnits(sum(p, (x) => x.out), o.decimals, 2)} ${o.symbol}`
            : '';
    const n = p?.reduce((t, x) => t + x.signatures, 0) ?? 1;
    const asked = ready && state.asked === keyNow();
    go.textContent = state.busy === 'signing' && !o.silent ? 'Confirm in your wallet…' : working() ? (sell ? 'Selling…' : 'Buying…') : `${asked ? 'Yes, ' : ''}${sell ? (asked ? 'sell' : 'Sell') : asked ? 'buy' : 'Buy'} ${o.symbol}${n > 1 && !o.silent ? ` · ${n} signatures` : ''}`;
    // More than is held, or nothing held at all: the button says so plainly instead of a switched-off "Buy" (owner 2026-12-21).
    const short = !working() && (over || (!sell && maxUsd < 0.005 && dollars() > 0));
    if (short) go.textContent = 'Insufficient balance';
    go.classList.toggle('is-short', short);
    go.disabled = !ready || over || state.busy !== '';
    const coin = p?.reduce((t, x) => t + x.coinUsd, 0) ?? 0;
    const native = home?.native ?? '';
    const used = p ? Math.round(p.reduce((t, x) => t + x.usd, 0) * 100) / 100 : 0;
    const spendsLess = p && used < dollars() - 0.01 ? `Spends $${used.toFixed(2)}: the rest is kept for network fees or is too small to move. ` : '';
    note.textContent = state.note || spendsLess + (coin > 0 && state.busy === '' ? `Keeps about $${coin.toFixed(2)} of it as ${native} in your wallet, for the network fee when you sell.` : '');
    const cost = p ? costOf(p) : null;
    get.title = q
      ? `Sold for ${dollar} on ${src!.name}, to this wallet. At least $${formatUnits(q.minOut, src!.decimals, 2)}${q.feeUsd !== null ? `, costs about $${q.feeUsd.toFixed(2)} with Aretia’s 0.58%` : ''}. The network fee is paid in ${src!.native}. Carried by Relay (relay.link).`
      : p
        ? `Paid from your balance: ${p.map((x) => `$${x.usd.toFixed(2)} on ${x.name}`).join(', ')}. At least ${formatUnits(sum(p, (x) => x.min), o.decimals, 4)} ${o.symbol}${cost !== null ? `, costs about $${cost.toFixed(2)} with Aretia’s 0.58%` : ''}, to your ${destName} wallet.`
        : '';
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
  const price = (): void => {
    window.clearTimeout(state.timer);
    const mine = ++state.seq;
    Object.assign(state, { quote: null, plan: null, note: '', asked: '', askedAt: Date.now() });
    const d = dollars();
    const u = sell ? units() : null;
    if (d > maxUsd + 0.004 || d < MIN_USD || (sell && !u)) {
      state.busy = '';
      if (d > 0 && d < MIN_USD) state.note = `The smallest ${sell ? 'sale' : 'buy'} is $${MIN_USD}.`;
      else if (sell && d > 0 && state.bal === null) state.note = `Reading your ${o.symbol} balance…`;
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
          if (mine === state.seq) state.note = (e instanceof Error ? e.message : 'No price right now.').replace('on this buy', sell ? 'on this sale' : 'on this buy');
        })
        .finally(() => {
          if (mine !== state.seq) return;
          state.busy = '';
          paint();
        });
    }, 450);
  };
  /** Puts an amount in the box and prices it. */
  function fill(text: string): void {
    if (working()) return;
    state.text = input.value = text;
    price();
  }
  input.addEventListener('input', () => {
    if (working()) {
      input.value = state.text;
      return;
    }
    state.text = input.value;
    price();
  });
  max.addEventListener('click', () => fill(maxUsd.toFixed(2)));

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
    paint();
  };
  const moved = 'The price has moved. Check the new amount, then press again. Nothing was sent.';

  const doSell = async (): Promise<void> => {
    const shown = quoteNow()!;
    // The token's network has to be paid in its own coin; if there is none, a little is bought from the dollars held anywhere.
    await ensureCoin(trader, dest, moneyFor(o.held, dest), say, false, o.mint);
    if (Date.now() - state.pricedAt > STALE_MS) {
      const change = await renew();
      if (change === null || change < 0.99) throw new Error(moved);
    }
    const q = state.quote ?? shown;
    const sold = plain(units() ?? 0n, o.decimals);
    const id = await sendMove(trader, q, src!, say, 'sale');
    state.busy = 'moving';
    state.note = `Sent. Selling your ${o.symbol} for ${dollar}…`;
    paint();
    const why = await relayWait(id, `The sale did not go through, so you still have your ${o.symbol}.`);
    if (why) throw new Error(why);
    state.note = `Done. The ${dollar} is in your balance.`;
    remember(id, sold, plain(q.expectedOut, src!.decimals));
  };

  const doBuy = async (): Promise<void> => {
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
    state.note = `Sent. Buying ${o.symbol}…`;
    paint();
    const ends = await Promise.all(waits);
    const done = ends.filter((x) => x.why === null).map((x) => x.order);
    for (const x of ends) if (x.why) problems.push(x.why);
    if (done.length > 0) remember(done[0]!.id, String(Math.round(done.reduce((t, x) => t + x.usd - x.coinUsd, 0) * 100) / 100), plain(sum(done, (x) => x.out), o.decimals));
    if (problems.length > 0) throw new Error(`${done.length > 0 ? 'Part of your order went through. ' : ''}${problems.join(' ')}`);
    state.note = `Done. ${o.symbol} is in your balance.`;
  };

  go.addEventListener('click', () => {
    if (state.busy !== '' || (sell ? !quoteNow() : !planNow())) return;
    // Ordinary trades go at once; a large, costly or risky one says why first and goes on the second press.
    const why = reason();
    if (why && state.asked !== keyNow()) {
      state.asked = keyNow();
      state.note = `${why} Press again to go ahead.`;
      return draw();
    }
    say(o.silent ? 'Sending your order…' : '');
    void (sell ? doSell() : doBuy())
      .then(() => {
        Object.assign(state, { text: '', quote: null, plan: null, balKey: '' });
      })
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : '';
        state.note = /reject|denied|cancelled by|user cancel/i.test(m) ? 'Cancelled. Nothing more was sent.' : m || 'Something went wrong. Check your wallet before trying again.';
        // What was priced may have been partly spent: the next press starts from a new price.
        Object.assign(state, { quote: null, plan: null, balKey: '' });
      })
      .finally(() => {
        state.busy = '';
        state.asked = '';
        paint();
        readAgain();
      });
  });

  paint = () => {
    if (input.value !== state.text && document.activeElement !== input) input.value = state.text;
    draw();
  };
  draw();
  // A sale needs the token balance, read from the network: price again once it is in.
  if (sell && state.bal === null) {
    const wait = (n: number): void => {
      if (box.isConnected && state.bal !== null) return working() ? undefined : price();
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
  if (quick.childElementCount > 0) box.append(amount, quick, get, go, note);
  else box.append(amount, get, go, note);
  return box;
}
