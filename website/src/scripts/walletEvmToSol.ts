/**
 * "Buy with USDC on another network" in the Solana swap card (owner 2026-12-18): when the money is USDC on BNB Chain, Ethereum, Base or
 * Polygon and the token is on Solana, Relay (relay.link) swaps it across in one go and pays the token to this person's own Solana wallet.
 * No SOL is needed. On Ethereum, Base and Polygon it is one signature and no gas coin either (USDC's own authorization, EIP-3009); on
 * BNB Chain (Binance's USDC has no such authorization) the wallet sends an approve and the order, and pays a little BNB for gas.
 * Asked through Aretia's /api/relay-move (which holds the key); every step of Relay's answer is checked by checkMove before signing.
 */
import type { HeldRow } from '../swings/balance/payWith.js';
import { browserStorage, SwapHistory } from '../swings/history.js';
import type { ChainId } from '../swings/core/types.js';
import { arrivalWait } from './walletOneTap.js';
import { checkMove, formatUnits, moveState, MOVE_SOURCES, type CheckedMove, type MoveSource } from '../swings/perps/relayMove.js';

export interface Eip1193Request {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}

/** The app's network names for Relay's source networks. */
const CHAIN_KEY: Record<string, number> = { bnb: 56, ethereum: 1, base: 8453, polygon: 137, arbitrum: 42161 };
/** Where a buy can be paid from: the move sources and USDC on Arbitrum (owner 2026-12-18), gas-free by signature (Relay supportsPermit, read 2026-12-18). */
const BUY_SOURCES: readonly MoveSource[] = [
  ...MOVE_SOURCES,
  { chainId: 42161, name: 'Arbitrum', usdc: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6, rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io/tx/', native: 'ETH', permit: true },
];
const SOLANA = 792703809;
const MIN_USD = 2;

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
}

/**
 * The USDC to pay with, worth at least $2: on the token's own network when there is enough there (no crossing, cheapest), otherwise
 * the largest holding on another source network.
 */
export function pickSource(held: readonly HeldRow[], homeChainId = 0): { src: MoveSource; usd: number } | null {
  let best: { src: MoveSource; usd: number } | null = null;
  for (const r of held) {
    const id = CHAIN_KEY[r.chain];
    const src = BUY_SOURCES.find((m) => m.chainId === id);
    if (!src || !r.address || r.address.toLowerCase() !== src.usdc || !(r.value >= MIN_USD)) continue;
    if (src.chainId === homeChainId) return { src, usd: r.value };
    if (!best || r.value > best.usd) best = { src, usd: r.value };
  }
  return best;
}

/**
 * Every USDC holding worth at least $2 that can pay for a buy: the token's own network first (no crossing), then the largest first.
 * Used to spend money spread over several networks in one go (owner 2026-12-18).
 */
export function allSources(held: readonly HeldRow[], homeChainId = 0): { src: MoveSource; usd: number }[] {
  const out: { src: MoveSource; usd: number }[] = [];
  for (const r of held) {
    const src = BUY_SOURCES.find((m) => m.chainId === CHAIN_KEY[r.chain]);
    if (!src || !r.address || r.address.toLowerCase() !== src.usdc || !(r.value >= MIN_USD)) continue;
    if (out.some((x) => x.src.chainId === src.chainId)) continue;
    out.push({ src, usd: Math.floor(r.value * 100) / 100 });
  }
  return out.sort((a, b) => (a.src.chainId === homeChainId ? -1 : b.src.chainId === homeChainId ? 1 : b.usd - a.usd));
}

/**
 * Splits a dollar amount over the holdings, in order, each piece at least $2 (Relay's smallest). A leftover under $2 is added to an
 * earlier piece when it fits there, and otherwise dropped. Cents throughout.
 */
export function splitBuy(dollars: number, sources: readonly { src: MoveSource; usd: number }[]): { src: MoveSource; usd: number }[] {
  let left = Math.round(dollars * 100);
  const out: { src: MoveSource; usd: number; cap: number }[] = [];
  for (const x of sources) {
    if (left <= 0) break;
    const cap = Math.round(x.usd * 100);
    const take = Math.min(cap, left);
    if (take >= MIN_USD * 100) {
      out.push({ src: x.src, usd: take, cap });
      left -= take;
    } else {
      const room = out.find((p) => p.cap - p.usd >= take);
      if (room) {
        room.usd += take;
        left -= take;
      }
    }
  }
  return out.map((p) => ({ src: p.src, usd: p.usd / 100 }));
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

async function tokenBalance(rpc: string, token: string, owner: string): Promise<bigint> {
  const data = '0x70a08231' + owner.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const res = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] }) });
  const v = ((await res.json()) as { result?: string }).result;
  return typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : 0n;
}

/** Dollars typed as the source USDC's smallest units. */
export function dollarUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/[$,\s]/g, ''));
  if (!m) return null;
  const cents = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  return cents > 0n ? cents * 10n ** BigInt(decimals - 2) : null;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const relayPost = async (payload: unknown): Promise<unknown> => {
  const res = await fetch('/api/relay-move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => null)) as { message?: string } | null;
  if (!res.ok) throw new Error(data?.message ?? 'Relay could not be reached. Try again shortly.');
  return data;
};

async function onNetwork(provider: Eip1193Request, src: MoveSource): Promise<void> {
  const hex = '0x' + src.chainId.toString(16);
  if (String(await provider.request({ method: 'eth_chainId' })).toLowerCase() === hex) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    if ((e as { code?: number } | null)?.code !== 4902) throw e;
    await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: src.name, nativeCurrency: { name: src.native, symbol: src.native, decimals: 18 }, rpcUrls: [src.rpc], blockExplorerUrls: [src.explorer.replace(/tx\/$/, '')] }] });
  }
}

async function mined(src: MoveSource, hash: string): Promise<boolean> {
  const from = Date.now();
  while (Date.now() - from < 180_000) {
    try {
      const res = await fetch(src.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }) });
      const r = ((await res.json()) as { result?: { status?: string } | null }).result;
      if (r?.status) return r.status === '0x1';
    } catch {
      // try again
    }
    await new Promise((r) => setTimeout(r, arrivalWait(Date.now() - from)));
  }
  return false;
}

// Kept across redraws of the swap card (it is rebuilt often).
const state = { mode: 'buy' as 'buy' | 'sell', text: '', quote: null as CheckedMove | null, key: '', busy: '' as '' | 'pricing' | 'signing' | 'moving', note: '', timer: 0, seq: 0, bal: null as bigint | null, balKey: '', plan: null as { src: MoveSource; units: bigint; quote: CheckedMove }[] | null, pricedAt: 0, askedAt: 0 };
/** Relay's prices are renewed quietly at this age, so a press always sends a fresh one. */
const FRESH_MS = 15_000;
/** ... while the person is still at it; a box left open stops asking. */
const AT_IT_MS = 180_000;
/** Older than this at the press (the tab was away): price again first. */
const STALE_MS = 25_000;

/**
 * The one-box Buy / Sell card (owner 2026-12-18): a dollar amount, what you get, one button. Buy pays with USDC on the token's own network
 * or on another one; Sell turns the token into USDC on its own network (Ethereum-style networks only). Null when neither can be offered.
 */
export function evmToSolanaPanel(o: ToSolOptions): HTMLElement | null {
  const dest = o.destChainId ?? SOLANA;
  const toSol = dest === SOLANA;
  const destName = o.destName ?? 'Solana';
  if (!o.provider) return null;
  const provider = o.provider;
  const pick = pickSource(o.held, dest);
  const home = MOVE_SOURCES.find((m) => m.chainId === dest) ?? null;
  const sellUsd = home && /^0x[0-9a-fA-F]{40}$/.test(o.mint) && o.mint.toLowerCase() !== home.usdc ? heldTokenUsd(o.held, dest, o.mint) : 0;
  const canSell = !!home && sellUsd >= MIN_USD;
  if (!pick && !canSell) return null;
  // The token page's own Buy / Sell buttons choose the side; null when that side cannot be done here, so the full card shows instead.
  if (o.mode) {
    if (o.mode === 'buy' ? !pick : !canSell) return null;
    state.mode = o.mode;
  }
  if (!pick) state.mode = 'sell';
  if (!canSell) state.mode = 'buy';
  const sell = state.mode === 'sell';
  // Sell is paid from the token's own network; buy from the chosen USDC.
  const src: MoveSource = sell ? home! : pick!.src;
  const sources = sell ? [] : allSources(o.held, dest);
  const maxUsd = sell ? Math.floor(sellUsd * 100) / 100 : Math.floor(sources.reduce((t, x) => t + x.usd, 0) * 100) / 100;
  const balKey = `${dest}:${o.mint}:${o.evmUser}`;
  if (sell && state.balKey !== balKey) {
    state.balKey = balKey;
    state.bal = null;
    void tokenBalance(home!.rpc, o.mint, o.evmUser).then((b) => {
      if (state.balKey === balKey) state.bal = b;
    }).catch(() => undefined);
  }
  const box = el('div', 'wapp-xbuy');
  if (pick && canSell && !o.mode) {
    const tabs = el('div', 'wapp-xbuy__tabs');
    tabs.setAttribute('role', 'tablist');
    for (const m of ['buy', 'sell'] as const) {
      const b = el('button', `wapp-xbuy__tab${state.mode === m ? ' is-on' : ''}`, m === 'buy' ? 'Buy' : 'Sell');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(state.mode === m));
      b.addEventListener('click', () => {
        if (state.mode === m || state.busy) return;
        state.mode = m;
        state.text = '';
        state.quote = null;
        state.note = '';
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
    if (d > maxUsd || quick.childElementCount >= 4) continue;
    const b = el('button', 'wapp__chip wapp__chip--btn', `$${d}`);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (state.busy === 'signing' || state.busy === 'moving') return;
      state.text = input.value = String(d);
      price();
    });
    quick.append(b);
  }
  const get = el('p', 'wapp-xbuy__get');
  const go = el('button', 'wapp__btn wapp__btn--primary wapp-xbuy__go');
  go.type = 'button';
  const note = el('p', 'wapp-xbuy__note');
  note.setAttribute('role', 'status');
  /** What goes in, in the paying token's units: USDC for a buy, the token for a sell (Max sells the whole balance). */
  const units = (): bigint | null => {
    if (!sell) return dollarUnits(state.text, 6);
    const d = Number(state.text.replace(/[$,\s]/g, ''));
    if (!(d > 0) || state.bal === null) return null;
    return sellUnits(d >= maxUsd ? sellUsd : d, sellUsd, state.bal);
  };
  const dollars = (): number => Number(state.text.replace(/[$,\s]/g, '')) || 0;
  /** A buy is one or more pieces, one per network the USDC is on (owner 2026-12-18: spend the whole balance in one go). */
  const buyKey = (): string => `buy:${o.mint}:${dollars().toFixed(2)}`;
  const plan = (): { src: MoveSource; units: bigint; quote: CheckedMove }[] | null => (!sell && state.key === buyKey() ? state.plan : null);
  const quoteBuy = async (from: MoveSource, u: bigint): Promise<CheckedMove> => {
    const body = toSol
      ? { action: 'buy-solana', originChainId: from.chainId, amount: u.toString(), user: o.evmUser, solanaRecipient: o.solanaUser, mint: o.mint }
      : { action: 'buy-token', originChainId: from.chainId, destinationChainId: dest, amount: u.toString(), user: o.evmUser, recipient: o.evmUser, token: o.mint };
    return checkMove(await relayPost(body), from, u, o.evmUser, { chainId: dest, currency: o.mint, recipient: toSol ? o.solanaUser : o.evmUser });
  };
  const draw = (): void => {
    const u = units();
    const over = dollars() > maxUsd + 0.004;
    const q = sell ? (state.key === `${state.mode}:${src.chainId}:${o.mint}:${u ?? ''}` ? state.quote : null) : null;
    const pl = plan();
    const ready = sell ? !!q : !!pl && pl.length > 0;
    const outSum = pl ? pl.reduce((t, x) => t + x.quote.expectedOut, 0n) : 0n;
    const minSum = pl ? pl.reduce((t, x) => t + x.quote.minOut, 0n) : 0n;
    const fee = pl && pl.every((x) => x.quote.feeUsd !== null) ? pl.reduce((t, x) => t + (x.quote.feeUsd ?? 0), 0) : null;
    get.textContent = over
      ? `You have $${maxUsd.toFixed(2)}`
      : state.busy === 'pricing'
        ? 'Getting the price…'
        : sell && q
          ? `You get ≈ $${formatUnits(q.expectedOut, src.decimals, 2)} USDC`
          : pl
            ? `You get ≈ ${formatUnits(outSum, o.decimals, 2)} ${o.symbol}`
            : '';
    const n = pl?.length ?? 1;
    go.textContent = state.busy === 'signing' && !o.silent ? 'Confirm in your wallet…' : state.busy === 'moving' || state.busy === 'signing' ? (sell ? 'Selling…' : 'Buying…') : `${sell ? 'Sell' : 'Buy'} ${o.symbol}${n > 1 && !o.silent ? ` · ${n} signatures` : ''}`;
    go.disabled = !ready || over || state.busy !== '';
    note.textContent = state.note;
    get.title = sell
      ? !q ? '' : `Sells about ${formatUnits(u ?? 0n, o.decimals, 4)} ${o.symbol} on ${src.name} for USDC to this wallet. At least $${formatUnits(q.minOut, src.decimals, 2)}${q.feeUsd !== null ? `, costs about $${q.feeUsd.toFixed(2)} with Aretia’s 0.58%` : ''}. A little ${src.native} pays the gas. Carried by Relay (relay.link).`
      : !pl ? '' : `Paid from your USDC on ${pl.map((x) => `${x.src.name} ($${formatUnits(x.units, 6, 2)})`).join(', ')}${pl.some((x) => !x.src.permit) ? '. A little gas coin is needed where USDC cannot be signed for' : ''}. At least ${formatUnits(minSum, o.decimals, 4)} ${o.symbol}${fee !== null ? `, costs about $${fee.toFixed(2)} with Aretia’s 0.58%` : ''}. Carried by Relay (relay.link) to your ${destName} wallet.`;
  };
  const pieces = async (d: number): Promise<{ src: MoveSource; units: bigint; quote: CheckedMove }[]> => {
    const parts = splitBuy(d, sources);
    if (parts.length === 0) throw new Error('No USDC to pay with.');
    return Promise.all(parts.map(async (x) => {
      const pu = dollarUnits(x.usd.toFixed(2), x.src.decimals)!;
      return { src: x.src, units: pu, quote: await quoteBuy(x.src, pu) };
    }));
  };
  const quoteSell = async (u: bigint): Promise<CheckedMove> =>
    checkMove(await relayPost({ action: 'sell-token', originChainId: src.chainId, amount: u.toString(), user: o.evmUser, token: o.mint }), src, u, o.evmUser, { chainId: src.chainId, currency: src.usdc, recipient: o.evmUser }, o.mint);
  /** Reads the price on screen again without blanking it. Gives the new least amount over the old one (1 = the same), or null when it was not read. */
  const renew = async (): Promise<number | null> => {
    const mine = state.seq;
    const ratio = (now: bigint, was: bigint): number => (was > 0n ? Number((now * 10_000n) / was) / 10_000 : 0);
    if (sell) {
      const u = units();
      const was = state.quote;
      if (!u || !was) return null;
      const q = await quoteSell(u);
      if (mine !== state.seq || state.quote !== was) return null;
      state.quote = q;
      state.pricedAt = Date.now();
      return ratio(q.minOut, was.minOut);
    }
    const was = plan();
    if (!was) return null;
    const next = await pieces(dollars());
    if (mine !== state.seq || state.plan !== was) return null;
    state.plan = next;
    state.pricedAt = Date.now();
    const sum = (p: typeof next): bigint => p.reduce((t, x) => t + x.quote.minOut, 0n);
    return ratio(sum(next), sum(was));
  };
  const price = (): void => {
    window.clearTimeout(state.timer);
    state.quote = null;
    state.plan = null;
    state.note = '';
    state.askedAt = Date.now();
    const u = units();
    const d = dollars();
    if (!u || d > maxUsd + 0.004 || d < MIN_USD) {
      state.busy = '';
      if (d > 0 && d < MIN_USD) state.note = `The smallest ${sell ? 'sale' : 'buy'} is $${MIN_USD}.`;
      else if (sell && d > 0 && state.bal === null) state.note = `Reading your ${o.symbol} balance…`;
      return draw();
    }
    state.busy = 'pricing';
    draw();
    const mine = ++state.seq;
    state.timer = window.setTimeout(() => {
      const work = sell
        ? quoteSell(u).then((q) => {
            if (mine !== state.seq) return;
            state.quote = q;
            state.pricedAt = Date.now();
            state.key = `${state.mode}:${src.chainId}:${o.mint}:${u}`;
          })
        : (async () => {
            const key = buyKey();
            const priced = await pieces(d);
            if (mine !== state.seq) return;
            state.pricedAt = Date.now();
            state.plan = priced;
            state.key = key;
          })();
      void work
        .catch((e: unknown) => {
          if (mine !== state.seq) return;
          state.note = (e instanceof Error ? e.message : 'No price right now.').replace('on this buy', sell ? 'on this sale' : 'on this buy');
        })
        .finally(() => {
          if (mine !== state.seq) return;
          state.busy = '';
          draw();
        });
    }, 450);
  };
  input.addEventListener('input', () => {
    state.text = input.value;
    price();
  });
  max.addEventListener('click', () => {
    state.text = input.value = maxUsd.toFixed(2);
    price();
  });
  /** Signs and sends one Relay order from one network; returns its request id. */
  const send = async (q: CheckedMove, from: MoveSource, tag: string): Promise<string> => {
    const what = sell ? 'sale' : 'buy';
    await onNetwork(provider, from);
    for (const [i, st] of q.steps.entries()) {
      const of = q.steps.length > 1 ? ` (${i + 1} of ${q.steps.length})` : '';
      if (st.kind === 'sign') {
        state.note = o.silent ? `${tag}Sending your order…` : `${tag}Sign in your wallet${of}. This is not a transaction and costs no gas.`;
        draw();
        const signature = String(await provider.request({ method: 'eth_signTypedData_v4', params: [o.evmUser, JSON.stringify(st.typed)] }));
        await relayPost({ action: 'permit', signature, body: st.post.body });
      } else {
        state.note = o.silent ? `${tag}${st.label === 'Approve' ? 'Getting ready' : 'Sending your order'}${of}…` : `${tag}${st.label === 'Approve' ? `Approve ${sell ? o.symbol : 'USDC'}` : `Confirm the ${what}`} in your wallet${of}…`;
        draw();
        const h = String(await provider.request({ method: 'eth_sendTransaction', params: [{ from: o.evmUser, to: st.to, data: st.data, value: '0x0' }] }));
        state.busy = 'moving';
        state.note = `${tag}Waiting for it to confirm…`;
        draw();
        if (!(await mined(from, h))) throw new Error(i === q.steps.length - 1 ? `The ${what} did not confirm. Check your wallet before trying again.` : 'The approval did not confirm. Nothing was spent.');
        state.busy = 'signing';
      }
    }
    return q.requestId;
  };
  go.addEventListener('click', () => {
    let pl = plan();
    if (state.busy !== '' || (sell ? !state.quote : !pl)) return;
    state.busy = 'signing';
    state.note = '';
    draw();
    let sent = 0;
    // What this trade was, kept for the history once it is done (Trades, the Assets menu's % and the chart's Entry line need it).
    const plain = (v: bigint, d: number): string => {
      const s = v.toString().padStart(d + 1, '0');
      const t = `${s.slice(0, s.length - d)}.${s.slice(s.length - d)}`.replace(/\.?0+$/, '');
      return t || '0';
    };
    const usdIn = sell ? null : dollars();
    const tokensOut = !sell && pl ? plain(pl.reduce((t, x) => t + x.quote.expectedOut, 0n), o.decimals) : null;
    const sellIn = sell ? plain(units() ?? 0n, o.decimals) : null;
    const usdOut = sell && state.quote ? plain(state.quote.expectedOut, src.decimals) : null;
    void (async (): Promise<void> => {
      const orders: { id: string; from: MoveSource }[] = [];
      if (Date.now() - state.pricedAt > STALE_MS) {
        const change = await renew();
        if (change === null || change < 0.99) {
          state.note = 'The price has moved. Check the new amount, then press again. Nothing was sent.';
          return;
        }
        pl = plan();
      }
      if (sell) orders.push({ id: await send(state.quote!, src, ''), from: src });
      else {
        for (const [i, x] of pl!.entries()) {
          const tag = pl!.length > 1 ? `${x.src.name}, ${i + 1} of ${pl!.length}: ` : '';
          // A later piece is priced again just before it is signed: the first price may have expired while the others were signed.
          const q = i === 0 ? x.quote : await quoteBuy(x.src, x.units);
          orders.push({ id: await send(q, x.src, tag), from: x.src });
          sent++;
        }
      }
      state.busy = 'moving';
      state.note = sell ? `Sent. Relay is selling your ${o.symbol} for USDC…` : `Sent. Relay is buying ${o.symbol} for your ${destName} wallet…`;
      draw();
      const open = new Set(orders.map((x) => x.id));
      const problems: string[] = [];
      const since = Date.now();
      while (open.size > 0 && Date.now() - since < 600_000) {
        await new Promise((r) => setTimeout(r, arrivalWait(Date.now() - since) * orders.length));
        for (const x of orders) {
          if (!open.has(x.id)) continue;
          let st: ReturnType<typeof moveState> = 'pending';
          try {
            st = moveState(await relayPost({ action: 'status', requestId: x.id }));
          } catch {
            // keep waiting
          }
          if (st === 'pending') continue;
          open.delete(x.id);
          if (st === 'refunded') problems.push(sell ? `Relay could not finish and gave the ${o.symbol} back.` : `Relay could not finish the part from ${x.from.name} and gave that USDC back there.`);
          if (st === 'failed') problems.push('Relay reports a failure. Check your wallet; contact Relay support with this wallet address.');
        }
      }
      if (problems.length > 0) throw new Error(problems.join(' '));
      if (open.size > 0) {
        state.note = sell ? 'Still on its way. The USDC will show in your wallet when it arrives.' : `Still on its way. ${o.symbol} will show in your ${destName} wallet when it arrives.`;
        return;
      }
      state.note = sell ? `Done. The USDC is in your ${src.name} wallet.` : `Done. ${o.symbol} is in your ${destName} wallet.`;
      try {
        const chain = (toSol ? 'solana' : (Object.keys(CHAIN_KEY).find((k) => CHAIN_KEY[k] === dest) ?? '')) as ChainId;
        const account = toSol ? (o.solanaUser ?? '') : o.evmUser;
        const usdc = toSol ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : (MOVE_SOURCES.find((m) => m.chainId === dest)?.usdc ?? src.usdc);
        if (chain && account) {
          new SwapHistory(browserStorage()).save({
            id: `relay:${orders[0]?.id ?? Date.now()}`,
            at: Date.now(),
            account,
            chain,
            provider: 'relay',
            fromSymbol: sell ? o.symbol : 'USDC',
            toSymbol: sell ? 'USDC' : o.symbol,
            amountIn: sell ? sellIn! : String(usdIn),
            expectedOut: sell ? usdOut! : tokensOut!,
            txId: orders[0]?.id ?? null,
            status: 'confirmed',
            fromAddress: sell ? o.mint : usdc,
            toAddress: sell ? usdc : o.mint,
          });
          window.dispatchEvent(new Event('aretia:holdings-refresh'));
          // Once more a moment later: the node that is read can be a few seconds behind.
          window.setTimeout(() => window.dispatchEvent(new Event('aretia:holdings-refresh')), 4_000);
        }
      } catch {
        // the history is a nicety
      }
      state.text = '';
      state.quote = null;
      state.plan = null;
      state.balKey = '';
    })()
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : '';
        const part = sent > 0 ? ` ${sent} of ${pl?.length ?? 1} parts were already sent and will still arrive.` : '';
        state.note = /reject|denied|cancel/i.test(m) ? `Cancelled.${part || ' Nothing was spent.'}` : (m || 'Something went wrong.') + part;
      })
      .finally(() => {
        state.busy = '';
        draw();
      });
  });
  draw();
  // A sale needs the token balance, read from the network: price again once it is in.
  if (sell && state.bal === null) {
    const wait = (n: number): void => {
      if (!box.isConnected && n < 48) return void window.setTimeout(() => wait(n + 1), 250);
      if (state.bal !== null) return price();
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
    if (!box.isConnected || document.hidden || renewing || state.busy !== '' || !(sell ? state.quote : plan()) || Date.now() - state.pricedAt < FRESH_MS || Date.now() - state.askedAt > AT_IT_MS) return;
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
