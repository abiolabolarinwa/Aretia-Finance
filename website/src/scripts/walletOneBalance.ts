/**
 * One balance (owner 2026-12-21): every dollar coin the person holds, on any network, buys any token on any network Aretia trades, and no
 * network's own coin has to be bought first. This file decides which money pays, and turns each part into an order that can be priced, signed
 * and followed. The Buy box (walletEvmToSol.ts) only shows the total and one button.
 *
 *  - USDC on Ethereum, Base, Polygon or Arbitrum crosses to another network by a signature alone (Relay pays the gas from the amount).
 *  - A buy on the same network is a normal transaction and needs that network's coin. When there is none the money goes by way of Arbitrum:
 *    two signatures, no coin.
 *  - Robinhood Chain has no USDC; its dollar coin is USDG, which works the same way.
 *  - Binance's USDC needs a one-time approval, so a little BNB: bought from the other money, or sent by Aretia (/api/bnb-gas) where that is on.
 *  - USDC and USDT on Solana: Aretia's fee payer covers the network (/api/sponsor), or the Solana router for a token on Solana itself.
 *  - A buy on an Ethereum-style network also leaves a little of its coin in the wallet, so the token can be sold again without looking for any.
 */
import type { HeldRow } from '../swings/balance/payWith.js';
import { ARB_TO_PERPS, checkMove, MOVE_SOURCES, moveState, PERMIT2, ROBINHOOD, type CheckedMove, type MoveSource } from '../swings/perps/relayMove.js';
import { crossQuote, crossSend, crossWait, SOLANA_STABLES } from '../swings/solana/crossBuy.js';
import { arrivalWait } from './walletOneTap.js';

export interface Eip1193Request {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}

/** The app's network names for Relay's network numbers. */
export const CHAIN_KEY: Record<string, number> = { bnb: 56, ethereum: 1, base: 8453, polygon: 137, arbitrum: 42161, robinhood: 4663 };
export const SOLANA = 792703809;
const BNB = 56;
const ARB: MoveSource = ARB_TO_PERPS;
export const PAY_SOURCES: readonly MoveSource[] = [...MOVE_SOURCES, ARB, ROBINHOOD];
/** Where a token can be sold in the box: every paying network but Arbitrum, which only carries money. */
export const TRADE_SOURCES: readonly MoveSource[] = [...MOVE_SOURCES, ROBINHOOD];
/** The network's own coin, as Relay names it. */
export const COIN = '0x0000000000000000000000000000000000000000';
export const MIN_USD = 2;
/** What an approval and a trade use at most, in gas. */
const TRADE_GAS = 450_000n;
/** The coin bought at a time: the smallest order that is not mostly fees. */
export const COIN_USD = 0.5;

export interface Money {
  kind: 'relay' | 'solana';
  name: string;
  usd: number;
  src?: MoveSource;
  mint?: string;
  /** Goes by way of Arbitrum, because the token's network is the same one and the wallet has no coin there. */
  via?: boolean;
  /** Needs a little of its network's coin before it can be spent. */
  needsCoin?: boolean;
  /** The network's own coin (ETH, BNB, POL), spent on that network; `of` is the dollar value of all of it. */
  native?: boolean;
  of?: number;
}

/** Kept back from the network's own coin for the trade's fee and a later sale. */
export const COIN_KEEP_USD: Readonly<Record<number, number>> = { 1: 3, 56: 0.3, 137: 0.1, 8453: 0.3, 4663: 0.3 };

export interface GasState {
  /** Enough of the coin for an approval and a trade. */
  ready: boolean;
  /** What to have for about two trades, in the coin's smallest units. */
  want: bigint;
  /** BNB Chain: the one-time approval is already there, so signatures are enough. */
  approved: boolean;
}

/** Everything that can pay, the way it should be spent: no crossing first, then the largest, then what needs a detour. Pure. */
export function moneyFor(held: readonly HeldRow[], dest: number, gas: { home?: GasState | null; bnb?: GasState | null } = {}): Money[] {
  const out: (Money & { rank: number })[] = [];
  for (const r of held) {
    if (!r.address || !(r.value >= MIN_USD)) continue;
    // Money on Solana crosses in orders of at most $10,000 (api/_crossBuy.ts).
    const usd = Math.floor((r.chain === 'solana' && dest !== SOLANA ? Math.min(r.value, 10_000) : r.value) * 100) / 100;
    if (r.chain === 'solana') {
      if (SOLANA_STABLES[r.address] && !out.some((m) => m.mint === r.address)) out.push({ kind: 'solana', name: 'Solana', usd, mint: r.address, rank: dest === SOLANA ? 0 : 1 });
      continue;
    }
    const src = PAY_SOURCES.find((m) => m.chainId === CHAIN_KEY[r.chain]);
    if (!src || r.address.toLowerCase() !== src.usdc || out.some((m) => m.src?.chainId === src.chainId)) continue;
    const home = src.chainId === dest;
    // Unknown gas (still being read) counts as there: it is read again when the order is priced.
    const noCoin = home ? gas.home?.ready === false : src.chainId === BNB && gas.bnb?.ready === false && !gas.bnb.approved;
    const via = home && noCoin;
    const needsCoin = noCoin && src.chainId === BNB && !gas.bnb?.approved;
    out.push({ kind: 'relay', name: src.name, usd, src, ...(via ? { via } : {}), ...(needsCoin ? { needsCoin } : {}), rank: via || needsCoin ? 2 : home ? 0 : 1 });
  }
  // The token's own network's coin pays too (owner 2026-12-22), after the dollars: less a little kept for fees.
  const coinSrc = dest !== SOLANA ? TRADE_SOURCES.find((m) => m.chainId === dest) : undefined;
  const coinRow = coinSrc ? held.find((r) => r.address === null && CHAIN_KEY[r.chain] === dest && r.value > 0) : undefined;
  if (coinSrc && coinRow) {
    const usd = Math.floor((coinRow.value - (COIN_KEEP_USD[dest] ?? 0.5)) * 100) / 100;
    if (usd >= MIN_USD) out.push({ kind: 'relay', name: `${coinSrc.native} on ${coinSrc.name}`, usd, src: coinSrc, native: true, of: coinRow.value, rank: 3 });
  }
  out.sort((a, b) => a.rank - b.rank || b.usd - a.usd);
  // What needs a coin has it bought from the other money, so that much is kept back there.
  if (out.some((m) => m.needsCoin)) {
    const payer = out.find((m) => m.src?.permit && !m.via && !m.needsCoin && m.usd >= MIN_USD + COIN_USD);
    if (payer) payer.usd = Math.round((payer.usd - COIN_USD) * 100) / 100;
  }
  return out.map((m) => {
    const money: Money & { rank?: number } = { ...m };
    delete money.rank;
    return money;
  });
}

/**
 * Splits a dollar amount over the money, in order, each part at least $2 (the smallest order). When the last part would be smaller, an
 * earlier one gives it the difference; what still cannot be placed is left out. Cents throughout. Pure.
 */
export function splitBuy<T extends { usd: number }>(dollars: number, money: readonly T[]): T[] {
  let left = Math.round(dollars * 100);
  const out: { m: T; take: number; cap: number }[] = [];
  for (const m of money) {
    if (left <= 0) break;
    const cap = Math.round(m.usd * 100);
    const take = Math.min(cap, left);
    if (take >= MIN_USD * 100) {
      out.push({ m, take, cap });
      left -= take;
      continue;
    }
    const least = MIN_USD * 100;
    const giver = cap >= least ? out.find((p) => p.take - (least - take) >= least) : undefined;
    if (giver) {
      giver.take -= least - take;
      out.push({ m, take: least, cap });
      left = 0;
    }
  }
  return out.map((p) => ({ ...p.m, usd: p.take / 100 }));
}

/** Dollars typed as a dollar coin's smallest units. */
export function dollarUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/[$,\s]/g, ''));
  if (!m) return null;
  const cents = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  return cents > 0n ? cents * 10n ** BigInt(decimals - 2) : null;
}
const unitsOf = (usd: number, decimals: number): bigint => dollarUnits(usd.toFixed(2), decimals) ?? 0n;

// ------------------------------------------------------------------ the networks

async function rpcOn<T>(src: MoveSource, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(src.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await res.json()) as { result?: T; error?: { message?: string } };
  if (j.error || j.result === undefined) throw new Error(j.error?.message ?? 'The network did not answer.');
  return j.result;
}
const pad = (a: string): string => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const big = (v: string): bigint => (/^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : 0n);

export async function tokenBalance(src: MoveSource, token: string, owner: string): Promise<bigint> {
  return big(await rpcOn<string>(src, 'eth_call', [{ to: token, data: `0x70a08231${pad(owner)}` }, 'latest']));
}

/** Whether this much coin is enough at this gas price, and how much to have. Pure. */
export function gasNeed(balance: bigint, gasPrice: bigint): { ready: boolean; want: bigint } {
  const one = gasPrice * TRADE_GAS;
  return { ready: balance >= one, want: one * 2n };
}

const gasCache = new Map<string, { at: number; p: Promise<GasState | null> }>();
/** The wallet's coin on a network, read at most every 20 seconds; null when it could not be read. */
export function gasState(chainId: number, user: string, fresh = false): Promise<GasState | null> {
  const src = PAY_SOURCES.find((m) => m.chainId === chainId);
  if (!src) return Promise.resolve(null);
  const key = `${chainId}:${user.toLowerCase()}`;
  const hit = gasCache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 20_000) return hit.p;
  const p = Promise.all([
    rpcOn<string>(src, 'eth_getBalance', [user, 'latest']),
    rpcOn<string>(src, 'eth_gasPrice', []),
    chainId === BNB ? rpcOn<string>(src, 'eth_call', [{ to: src.usdc, data: `0xdd62ed3e${pad(user)}${pad(PERMIT2)}` }, 'latest']) : Promise.resolve('0x0'),
  ])
    .then(([bal, price, allowed]) => ({ ...gasNeed(big(bal), big(price)), approved: big(allowed) > 10n ** 24n }))
    .catch(() => {
      gasCache.delete(key);
      return null;
    });
  gasCache.set(key, { at: Date.now(), p });
  return p;
}

export async function mined(src: MoveSource, hash: string): Promise<boolean> {
  const from = Date.now();
  while (Date.now() - from < 180_000) {
    try {
      const r = await rpcOn<{ status?: string } | null>(src, 'eth_getTransactionReceipt', [hash]);
      if (r?.status) return r.status === '0x1';
    } catch {
      // try again
    }
    await new Promise((r) => setTimeout(r, arrivalWait(Date.now() - from)));
  }
  return false;
}

export async function onNetwork(provider: Eip1193Request, src: MoveSource): Promise<void> {
  const hex = '0x' + src.chainId.toString(16);
  if (String(await provider.request({ method: 'eth_chainId' })).toLowerCase() === hex) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    if ((e as { code?: number } | null)?.code !== 4902) throw e;
    await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: src.name, nativeCurrency: { name: src.native, symbol: src.native, decimals: 18 }, rpcUrls: [src.rpc], blockExplorerUrls: [src.explorer.replace(/tx\/$/, '')] }] });
  }
}

export const relayPost = async (payload: unknown): Promise<unknown> => {
  const res = await fetch('/api/relay-move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => null)) as { message?: string } | null;
  if (!res.ok) throw new Error(data?.message ?? 'The price service could not be reached. Try again shortly.');
  return data;
};

/** Follows one Relay order to its end: null when it arrived, otherwise what happened, in plain words. */
export async function relayWait(requestId: string, refunded: string): Promise<string | null> {
  const since = Date.now();
  while (Date.now() - since < 600_000) {
    await new Promise((r) => setTimeout(r, arrivalWait(Date.now() - since)));
    let st: ReturnType<typeof moveState> = 'pending';
    try {
      st = moveState(await relayPost({ action: 'status', requestId }));
    } catch {
      // keep waiting
    }
    if (st === 'done') return null;
    if (st === 'refunded') return refunded;
    if (st === 'failed') return 'This order failed. Check your wallet before trying again.';
  }
  return 'It is still on its way and will show in your wallet when it arrives.';
}

// ------------------------------------------------------------------ orders

export interface Trader {
  provider: Eip1193Request;
  evmUser: string;
  solUser: string;
  /** Signs without a pop-up (the email / Google wallet). */
  silent: boolean;
  /** Signs a Solana transaction; absent while Aretia's fee payer is not available. */
  signSolana?: (tx: unknown) => Promise<unknown>;
  /** A buy on Solana with Solana money, through the app's own router. */
  local?: (mint: string, units: bigint) => Promise<LocalOrder>;
}
export interface LocalOrder {
  out: bigint;
  min: bigint;
  costUsd: number | null;
  /** Signs, sends and follows it: null when it went through, otherwise what happened. */
  send(): Promise<string | null>;
}
export interface Target {
  dest: number;
  token: string;
  symbol: string;
}
export type Say = (text: string) => void;
/** One part of a buy, priced. `send` signs it and gives back the wait for its arrival (null: arrived; text: what went wrong). */
export interface Order {
  name: string;
  usd: number;
  out: bigint;
  min: bigint;
  costUsd: number | null;
  signatures: number;
  /** Dollars of the network's coin left in the wallet for selling later. */
  coinUsd: number;
  id: string;
  send(say: Say): Promise<() => Promise<string | null>>;
}

/** Signs and sends the steps of one Relay order; returns when it is with Relay. */
export async function sendMove(t: Trader, q: CheckedMove, from: MoveSource, say: Say, what: string): Promise<string> {
  await onNetwork(t.provider, from);
  for (const [i, st] of q.steps.entries()) {
    const of = q.steps.length > 1 ? ` (${i + 1} of ${q.steps.length})` : '';
    if (st.kind === 'sign') {
      say(t.silent ? 'Sending your order…' : `Sign in your wallet${of}. This is not a transaction and costs no gas.`);
      const signature = String(await t.provider.request({ method: 'eth_signTypedData_v4', params: [t.evmUser, JSON.stringify(st.typed)] }));
      await relayPost({ action: 'permit', signature, body: st.post.body, endpoint: st.post.endpoint });
      continue;
    }
    say(t.silent ? (st.label === 'Approve' ? 'Getting ready…' : 'Sending your order…') : `${st.label === 'Approve' ? 'Approve it' : `Confirm the ${what}`} in your wallet${of}…`);
    const h = String(await t.provider.request({ method: 'eth_sendTransaction', params: [{ from: t.evmUser, to: st.to, data: st.data, value: st.value || '0x0' }] }));
    say('Waiting for it to confirm…');
    if (!(await mined(from, h))) throw new Error(i === q.steps.length - 1 ? `The ${what} did not confirm. Check your wallet before trying again.` : 'The approval did not confirm. Nothing was spent.');
  }
  return q.requestId;
}

/** Relay moves USDC by a signature on every one of these networks (on BNB Chain through Permit2, after its one-time approval). */
const signs = (src: MoveSource): MoveSource => ({ ...src, permit: true });

/** USDC on one network buys something on another (or the same), checked against exactly what was asked. */
/** A buy on the token's own network paid in that network's coin, checked like any other. */
async function quoteNativeBuy(t: Trader, from: MoveSource, units: bigint, to: Target): Promise<CheckedMove> {
  const body = { action: 'buy-token', originChainId: from.chainId, destinationChainId: to.dest, amount: units.toString(), user: t.evmUser, recipient: t.evmUser, token: to.token, pay: 'native' };
  return checkMove(await relayPost(body), from, units, t.evmUser, { chainId: to.dest, currency: to.token, recipient: t.evmUser }, COIN);
}
async function quoteBuy(t: Trader, from: MoveSource, units: bigint, to: Target, coinUsd = 0): Promise<CheckedMove> {
  const sol = to.dest === SOLANA;
  const coin = coinUsd > 0 ? { coin: Math.round(coinUsd * 1e6).toString() } : {};
  const body = sol
    ? { action: 'buy-solana', originChainId: from.chainId, amount: units.toString(), user: t.evmUser, solanaRecipient: t.solUser, mint: to.token }
    : { action: 'buy-token', originChainId: from.chainId, destinationChainId: to.dest, amount: units.toString(), user: t.evmUser, recipient: t.evmUser, token: to.token, ...coin };
  return checkMove(await relayPost(body), signs(from), units, t.evmUser, { chainId: to.dest, currency: to.token, recipient: sol ? t.solUser : t.evmUser });
}
/** USDC to Arbitrum's USDC in the same wallet, by signature. */
async function quotePool(t: Trader, from: MoveSource, units: bigint): Promise<CheckedMove> {
  return checkMove(await relayPost({ action: 'pool', originChainId: from.chainId, amount: units.toString(), user: t.evmUser }), signs(from), units, t.evmUser, { chainId: ARB.chainId, currency: ARB.usdc, recipient: t.evmUser });
}

/** The dollars of coin to buy so that `want` units arrive, from what a first order would give. Null when it is out of proportion. Pure. */
export function coinDollars(want: bigint, gives: bigint, forUsd: number, most: number): number | null {
  if (gives <= 0n) return null;
  if (gives >= want) return forUsd;
  const usd = Math.ceil(forUsd * (Number(want) / Number(gives)) * 110) / 100;
  return usd <= most ? usd : null;
}

/** Dollars of the network's coin to leave with a buy of this size, for selling later: small, and never a large share. Pure. */
export function coinToLeave(dest: number, usd: number): number {
  if (dest === 1) return usd >= 10 ? 2 : 0;
  return usd >= 5 ? 0.5 : usd >= 2.5 ? 0.25 : 0;
}

/** An order for a little of a network's coin, or null when it cannot be had for a sensible amount. */
async function coinOrder(t: Trader, from: MoveSource, dest: number, want: bigint, most: number): Promise<{ q: CheckedMove; usd: number } | null> {
  const start = dest === 1 ? 2 : COIN_USD;
  if (most < start) return null;
  const to: Target = { dest, token: COIN, symbol: '' };
  try {
    const first = await quoteBuy(t, from, unitsOf(start, from.decimals), to);
    const usd = coinDollars(want, first.minOut, start, most);
    if (usd === null) return null;
    return usd === start ? { q: first, usd } : { q: await quoteBuy(t, from, unitsOf(usd, from.decimals), to), usd };
  } catch {
    return null;
  }
}
/** Buys a little coin for a network from any other money, and waits until it is there. */
export async function ensureCoin(t: Trader, chainId: number, money: readonly Money[], say: Say, approvalOnly = false, sellToken?: string): Promise<void> {
  const src = PAY_SOURCES.find((m) => m.chainId === chainId)!;
  const g = await gasState(chainId, t.evmUser, true);
  if (!g || g.ready || (approvalOnly && g.approved)) return;
  say(`Getting a little ${src.native} for the network fee…`);
  const enough = (m: Money): boolean => m.usd >= COIN_USD * 1.2;
  const other = money.find((m) => m.src?.permit && m.src.chainId !== chainId && enough(m));
  const here = money.find((m) => m.src?.permit && m.src.chainId === chainId && enough(m));
  const sol = money.find((m) => m.kind === 'solana' && m.usd >= MIN_USD);
  const back = 'The network fee could not be bought. Nothing else was sent.';
  let sent = false;
  if (other?.src) {
    const c = await coinOrder(t, other.src, chainId, g.want, Math.min(15, other.usd));
    if (c) {
      sent = true;
      const why = await relayWait(await sendMove(t, c.q, other.src, say, 'network fee'), back);
      if (why) throw new Error(why);
    }
  }
  // By way of Arbitrum, as a buy on the same network with no coin does. Priced from there first, to know how much to move.
  const aim = !sent && here?.src ? await coinOrder(t, ARB, chainId, g.want, Math.min(15, here.usd / 1.2)) : null;
  if (!sent && here?.src && aim) {
    const q = await quotePool(t, here.src, unitsOf(aim.usd * 1.05 + 0.1, here.src.decimals));
    sent = true;
    const why = await relayWait(await sendMove(t, q, here.src, say, 'network fee'), back);
    if (why) throw new Error(why);
    const next = await quoteBuy(t, ARB, q.minOut, { dest: chainId, token: COIN, symbol: src.native });
    const why2 = await relayWait(await sendMove(t, next, ARB, say, 'network fee'), back);
    if (why2) throw new Error(why2);
  }
  if (!sent && sol?.mint && t.signSolana) {
    const units = unitsOf(chainId === 1 ? Math.min(sol.usd, 4) : MIN_USD, 6);
    const q = await crossQuote({ user: t.solUser, recipient: t.evmUser, chain: Object.keys(CHAIN_KEY).find((k) => CHAIN_KEY[k] === chainId)!, token: COIN, mint: sol.mint, units });
    sent = true;
    if ((await crossWait(await crossSend(q, t.signSolana, { user: t.solUser, mint: sol.mint, units }))) === 'failed') throw new Error(back);
  }
  if (!sent && approvalOnly && chainId === BNB) {
    const res = await fetch('/api/bnb-gas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: t.evmUser }) });
    const b = (await res.json().catch(() => null)) as { hash?: string } | null;
    // It pays for the approval only, so the check below (a whole trade) does not apply.
    if (res.ok && b?.hash && (await mined(src, b.hash))) return;
  }
  // Selling a BNB Chain token with no BNB and no other money (owner 2026-12-22): Aretia sends the BNB for the sale.
  if (!sent && !approvalOnly && sellToken && chainId === BNB) {
    const res = await fetch('/api/bnb-gas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: t.evmUser, token: sellToken }) });
    const b = (await res.json().catch(() => null)) as { hash?: string; error?: string; message?: string } | null;
    if (res.ok && b?.hash && (await mined(src, b.hash))) sent = true;
    // Say why Aretia's BNB was not sent, instead of the general note below (owner 2026-12-22).
    else if (!res.ok) throw new Error(`Aretia could not send the BNB for this sale: ${b?.message ?? `error ${res.status}`} Nothing was sent.`);
    else if (b?.hash) throw new Error(`Aretia sent the BNB for this sale, but it has not arrived yet. Nothing else was sent. Try again in a minute.`);
  }
  if (!sent) throw new Error(`This needs a little ${src.native} on ${src.name} for the network fee, and there is no other money in your balance to get it from. Add some USDC on any other network, or a little ${src.native}. Nothing was sent.`);
  for (let i = 0; i < 12; i++) {
    if ((await gasState(chainId, t.evmUser, true))?.ready) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`The ${src.native} for the network fee has not arrived yet, or the network is unusually busy. Nothing else was sent. Try again in a moment.`);
}

/** A priced order for one part of a buy. `coin`: dollars of it to leave in the wallet as the token network's own coin. */
async function priceOrder(t: Trader, m: Money, to: Target, money: readonly Money[], coin: number): Promise<Order> {
  if (m.kind === 'solana') {
    const units = unitsOf(m.usd, 6);
    if (to.dest === SOLANA) {
      if (!t.local) throw new Error('Solana trading is not ready yet.');
      const q = await t.local(m.mint!, units);
      const send = async (say: Say): Promise<() => Promise<string | null>> => {
        say(t.silent ? 'Sending your order…' : 'Confirm in your wallet…');
        const why = await q.send();
        return () => Promise.resolve(why);
      };
      return { name: m.name, usd: m.usd, out: q.out, min: q.min, costUsd: q.costUsd, signatures: 1, coinUsd: 0, id: `sol-${Date.now()}`, send };
    }
    if (!t.signSolana) throw new Error('Your Solana money cannot be used on this network right now.');
    const sign = t.signSolana;
    const q = await crossQuote({ user: t.solUser, recipient: t.evmUser, chain: Object.keys(CHAIN_KEY).find((k) => CHAIN_KEY[k] === to.dest)!, token: to.token, mint: m.mint!, units, ...(coin > 0 ? { coin: Math.round(coin * 1e6).toString() } : {}) });
    const out = /^\d+$/.test(q.receive.amount) ? BigInt(q.receive.amount) : 0n;
    if (out <= 0n) throw new Error('No price for this token right now. Try again in a moment.');
    const coinUsd = q.coinUsd ?? 0;
    const got = q.receive.usd === null ? NaN : Number(q.receive.usd);
    const send = async (say: Say): Promise<() => Promise<string | null>> => {
      say(t.silent ? 'Sending your order…' : 'Confirm in your wallet…');
      const id = await crossSend(q, sign, { user: t.solUser, mint: m.mint!, units });
      return async () => {
        const end = await crossWait(id);
        return end === 'done' ? null : end === 'failed' ? 'The part from Solana did not go through. That money is returned to your balance.' : 'The part from Solana is still on its way.';
      };
    };
    return { name: m.name, usd: m.usd, out, min: q.receive.min && /^\d+$/.test(q.receive.min) ? BigInt(q.receive.min) : (out * 97n) / 100n, costUsd: Number.isFinite(got) ? Math.max(0, m.usd - got - coinUsd) : null, signatures: 1, coinUsd, id: q.ticket.slice(0, 24), send };
  }

  const src = m.src!;
  const refunded = `The part from ${src.name} did not go through. That money is back in your balance.`;
  if (m.native) {
    // The coin's units for these dollars, from the wallet's balance now and what all of it is worth.
    const bal = big(await rpcOn<string>(src, 'eth_getBalance', [t.evmUser, 'latest']));
    const units = m.of && m.of > 0 ? (bal * BigInt(Math.round(Math.min(1, m.usd / m.of) * 1e6))) / 1_000_000n : 0n;
    if (units <= 0n) throw new Error(`Your ${src.native} balance could not be read. Try again in a moment.`);
    const q = await quoteNativeBuy(t, src, units, to);
    const send = async (say: Say): Promise<() => Promise<string | null>> => {
      const id = await sendMove(t, q, src, say, 'buy');
      return () => relayWait(id, `The buy did not go through. Your ${src.native} is back in your balance.`);
    };
    return { name: m.name, usd: m.usd, out: q.expectedOut, min: q.minOut, costUsd: q.feeUsd, signatures: q.steps.length, coinUsd: 0, id: q.requestId, send };
  }
  if (m.via) {
    const hop = await quotePool(t, src, unitsOf(m.usd, src.decimals));
    const first = await quoteBuy(t, ARB, hop.minOut, to, coin);
    const hopCost = Math.max(0, m.usd - Number(hop.expectedOut) / 1e6);
    const send = async (say: Say): Promise<() => Promise<string | null>> => {
      if (m.needsCoin) await ensureCoin(t, src.chainId, money, say, true);
      const why = await relayWait(await sendMove(t, hop, src, say, 'buy'), refunded);
      if (why) throw new Error(why);
      // Priced again now that the money is there: the first price was read before the move.
      const now = await quoteBuy(t, ARB, hop.minOut, to, coin);
      if (now.minOut < (first.minOut * 97n) / 100n) throw new Error('The price moved while your order was on its way, so it was stopped. Your money is safe in your balance. Press again to buy at the new price.');
      const id = await sendMove(t, now, ARB, say, 'buy');
      return () => relayWait(id, refunded);
    };
    return { name: src.name, usd: m.usd, out: first.expectedOut, min: first.minOut, costUsd: first.feeUsd === null ? null : hopCost + first.feeUsd, signatures: hop.steps.length + first.steps.length, coinUsd: first.coinUsd ?? 0, id: first.requestId, send };
  }
  const q = await quoteBuy(t, src, unitsOf(m.usd, src.decimals), to, src.chainId === to.dest ? 0 : coin);
  const send = async (say: Say): Promise<() => Promise<string | null>> => {
    if (m.needsCoin) await ensureCoin(t, src.chainId, money, say, true);
    const id = await sendMove(t, q, src, say, 'buy');
    return () => relayWait(id, refunded);
  };
  return { name: src.name, usd: m.usd, out: q.expectedOut, min: q.minOut, costUsd: q.feeUsd, signatures: q.steps.length, coinUsd: q.coinUsd ?? 0, id: q.requestId, send };
}

/** The whole buy, priced: reads what each network needs, chooses the money and prices every part at once. */
export async function priceBuy(t: Trader, held: readonly HeldRow[], dollars: number, to: Target): Promise<Order[]> {
  const evm = to.dest !== SOLANA;
  const [home, bnb] = await Promise.all([evm ? gasState(to.dest, t.evmUser) : null, held.some((r) => r.chain === 'bnb' && r.value >= MIN_USD) ? gasState(BNB, t.evmUser) : null]);
  const all = moneyFor(held, to.dest, { home, bnb }).filter((m) => m.kind === 'relay' || (evm ? !!t.signSolana : !!t.local));
  const parts = splitBuy(dollars, all);
  if (parts.length === 0) throw new Error('No USDC to pay with.');
  // One part leaves the coin for selling: the first that crosses to the token's network. Not when the wallet already has enough.
  const carrier = evm && home && !home.ready ? parts.findIndex((m) => coinToLeave(to.dest, m.usd) > 0 && (m.kind === 'solana' || m.via || m.src!.chainId !== to.dest)) : -1;
  return Promise.all(parts.map((m, i) => priceOrder(t, m, to, all, i === carrier ? coinToLeave(to.dest, m.usd) : 0)));
}

/** The dollars held that can pay, on every network together, however small each is. Pure. */
export function dollarsHeld(held: readonly HeldRow[]): number {
  return held.reduce((t, r) => {
    const src = PAY_SOURCES.find((m) => m.chainId === CHAIN_KEY[r.chain]);
    const pays = !!r.address && (r.chain === 'solana' ? !!SOLANA_STABLES[r.address] : !!src && r.address.toLowerCase() === src.usdc);
    return pays && r.value > 0 ? t + r.value : t;
  }, 0);
}

/**
 * What the Buy box says when there is nothing it can spend yet. It never asks for money on the token's own network, nor for that network's
 * coin: any network will do (owner 2026-12-21). `held` is null while the balances are still being read. Pure.
 */
export function nothingToSpend(held: readonly HeldRow[] | null, symbol: string, hasWallet: boolean, walletKind: string): string {
  if (held === null) return 'Reading your balance…';
  const usd = (v: number): string => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const dollars = dollarsHeld(held);
  if (dollars >= MIN_USD && !hasWallet) return `You have ${usd(dollars)} to spend. Connect ${walletKind} wallet too, so ${symbol} has somewhere to arrive.`;
  if (dollars >= MIN_USD) return `You have ${usd(dollars)}, but a buy needs at least $${MIN_USD} on one network. Add a little more USDC on any network to buy ${symbol}.`;
  const others = held.reduce((t, r) => t + (r.value > 0 ? r.value : 0), 0) - dollars;
  if (others >= MIN_USD) return `Your ${usd(others)} is in other coins. Swap some of it to USDC, on any network, then buy ${symbol} with it.`;
  return `${dollars >= 0.01 ? `You have ${usd(dollars)}. ` : ''}Add USDC on any network to buy ${symbol}. You need no other coin.`;
}

/** Why a trade deserves a second look before it is sent, or null. Pure. */
export function secondLook(f: { usd: number; costUsd: number | null; risk: string | null }): string | null {
  if (f.risk) return f.risk;
  if (f.costUsd !== null && f.usd >= 5 && f.costUsd / f.usd > 0.05) return `This trade loses about $${f.costUsd.toFixed(2)} of $${f.usd.toFixed(2)} to fees and the price it moves.`;
  if (f.usd > 1_000) return `This is a large trade: $${f.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}.`;
  return null;
}
