/**
 * "Buy with USDC on another network" in the Solana swap card (owner 2026-12-18): when the money is USDC on BNB Chain, Ethereum, Base or
 * Polygon and the token is on Solana, Relay (relay.link) swaps it across in one go and pays the token to this person's own Solana wallet.
 * No SOL is needed. On Ethereum, Base and Polygon it is one signature and no gas coin either (USDC's own authorization, EIP-3009); on
 * BNB Chain (Binance's USDC has no such authorization) the wallet sends an approve and the order, and pays a little BNB for gas.
 * Asked through Aretia's /api/relay-move (which holds the key); every step of Relay's answer is checked by checkMove before signing.
 */
import type { HeldRow } from '../swings/balance/payWith.js';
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
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(src.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }) });
      const r = ((await res.json()) as { result?: { status?: string } | null }).result;
      if (r?.status) return r.status === '0x1';
    } catch {
      // try again
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

// Kept across redraws of the swap card (it is rebuilt often).
const state = { mode: 'buy' as 'buy' | 'sell', text: '', quote: null as CheckedMove | null, key: '', busy: '' as '' | 'pricing' | 'signing' | 'moving', note: '', timer: 0, seq: 0, bal: null as bigint | null, balKey: '' };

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
  const maxUsd = Math.floor((sell ? sellUsd : pick!.usd) * 100) / 100;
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
  const get = el('p', 'wapp-xbuy__get');
  const go = el('button', 'wapp__btn wapp__btn--primary wapp-xbuy__go');
  go.type = 'button';
  const note = el('p', 'wapp-xbuy__note');
  note.setAttribute('role', 'status');
  /** What goes in, in the paying token's units: USDC for a buy, the token for a sell (Max sells the whole balance). */
  const units = (): bigint | null => {
    if (!sell) return dollarUnits(state.text, src.decimals);
    const d = Number(state.text.replace(/[$,\s]/g, ''));
    if (!(d > 0) || state.bal === null) return null;
    return sellUnits(d >= maxUsd ? sellUsd : d, sellUsd, state.bal);
  };
  const dollars = (): number => Number(state.text.replace(/[$,\s]/g, '')) || 0;
  const draw = (): void => {
    const u = units();
    const over = dollars() > maxUsd + 0.004;
    const q = state.key === `${state.mode}:${src.chainId}:${o.mint}:${u ?? ''}` ? state.quote : null;
    get.textContent = over
      ? `You have $${maxUsd.toFixed(2)}`
      : state.busy === 'pricing'
        ? 'Getting the price…'
        : q
          ? sell ? `You get ≈ $${formatUnits(q.expectedOut, src.decimals, 2)} USDC` : `You get ≈ ${formatUnits(q.expectedOut, o.decimals, 2)} ${o.symbol}`
          : '';
    go.textContent = state.busy === 'signing' ? 'Confirm in your wallet…' : state.busy === 'moving' ? (sell ? 'Selling…' : 'Buying…') : `${sell ? 'Sell' : 'Buy'} ${o.symbol}`;
    go.disabled = !q || over || state.busy !== '';
    note.textContent = state.note;
    get.title = !q ? '' : sell
      ? `Sells about ${formatUnits(u ?? 0n, o.decimals, 4)} ${o.symbol} on ${src.name} for USDC to this wallet. At least $${formatUnits(q.minOut, src.decimals, 2)}${q.feeUsd !== null ? `, costs about $${q.feeUsd.toFixed(2)} with Aretia’s 0.58%` : ''}. A little ${src.native} pays the gas. Carried by Relay (relay.link).`
      : `Paid from your USDC on ${src.name}${src.permit ? '' : ` (a little ${src.native} for gas)`}. At least ${formatUnits(q.minOut, o.decimals, 4)} ${o.symbol}${q.feeUsd !== null ? `, costs about $${q.feeUsd.toFixed(2)} with Aretia’s 0.58%` : ''}. Carried by Relay (relay.link) to your ${destName} wallet.`;
  };
  const price = (): void => {
    window.clearTimeout(state.timer);
    state.quote = null;
    state.note = '';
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
    const key = `${state.mode}:${src.chainId}:${o.mint}:${u}`;
    const body = sell
      ? { action: 'sell-token', originChainId: src.chainId, amount: u.toString(), user: o.evmUser, token: o.mint }
      : toSol
        ? { action: 'buy-solana', originChainId: src.chainId, amount: u.toString(), user: o.evmUser, solanaRecipient: o.solanaUser, mint: o.mint }
        : { action: 'buy-token', originChainId: src.chainId, destinationChainId: dest, amount: u.toString(), user: o.evmUser, recipient: o.evmUser, token: o.mint };
    state.timer = window.setTimeout(() => {
      void relayPost(body)
        .then((data) => {
          if (mine !== state.seq) return;
          state.quote = sell
            ? checkMove(data, src, u, o.evmUser, { chainId: src.chainId, currency: src.usdc, recipient: o.evmUser }, o.mint)
            : checkMove(data, src, u, o.evmUser, { chainId: dest, currency: o.mint, recipient: toSol ? o.solanaUser : o.evmUser });
          state.key = key;
        })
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
  go.addEventListener('click', () => {
    const q = state.quote;
    if (!q) return;
    state.busy = 'signing';
    state.note = '';
    draw();
    const what = sell ? 'sale' : 'buy';
    void (async (): Promise<void> => {
      await onNetwork(provider, src);
      for (const [i, st] of q.steps.entries()) {
        const of = q.steps.length > 1 ? ` (${i + 1} of ${q.steps.length})` : '';
        if (st.kind === 'sign') {
          state.note = `Sign in your wallet${of}. This is not a transaction and costs no gas.`;
          draw();
          const signature = String(await provider.request({ method: 'eth_signTypedData_v4', params: [o.evmUser, JSON.stringify(st.typed)] }));
          await relayPost({ action: 'permit', signature, body: st.post.body });
        } else {
          state.note = `${st.label === 'Approve' ? `Approve ${sell ? o.symbol : 'USDC'}` : `Confirm the ${what}`} in your wallet${of}…`;
          draw();
          const h = String(await provider.request({ method: 'eth_sendTransaction', params: [{ from: o.evmUser, to: st.to, data: st.data, value: '0x0' }] }));
          state.busy = 'moving';
          state.note = 'Waiting for it to confirm…';
          draw();
          if (!(await mined(src, h))) throw new Error(i === q.steps.length - 1 ? `The ${what} did not confirm. Check your wallet before trying again.` : 'The approval did not confirm. Nothing was spent.');
        }
      }
      state.busy = 'moving';
      state.note = sell ? `Sent. Relay is selling your ${o.symbol} for USDC…` : `Sent. Relay is buying ${o.symbol} for your ${destName} wallet…`;
      draw();
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        let st: ReturnType<typeof moveState> = 'pending';
        try {
          st = moveState(await relayPost({ action: 'status', requestId: q.requestId }));
        } catch {
          // keep waiting
        }
        if (st === 'refunded') throw new Error(sell ? `Relay could not finish and gave the ${o.symbol} back.` : `Relay could not finish and gave the USDC back on ${src.name}.`);
        if (st === 'failed') throw new Error('Relay reports a failure. Check your wallet; contact Relay support with this wallet address.');
        if (st === 'done') {
          state.note = sell ? `Done. The USDC is in your ${src.name} wallet.` : `Done. ${o.symbol} is in your ${destName} wallet.`;
          state.text = '';
          state.quote = null;
          state.balKey = '';
          return;
        }
      }
      state.note = sell ? 'Still on its way. The USDC will show in your wallet when it arrives.' : `Still on its way. ${o.symbol} will show in your ${destName} wallet when it arrives.`;
    })()
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : '';
        state.note = /reject|denied|cancel/i.test(m) ? 'Cancelled. Nothing was spent.' : m || 'Something went wrong.';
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
  box.append(amount, get, go, note);
  return box;
}
