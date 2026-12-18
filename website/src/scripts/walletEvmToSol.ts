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
const CHAIN_KEY: Record<string, number> = { bnb: 56, ethereum: 1, base: 8453, polygon: 137 };
const SOLANA = 792703809;
const MIN_USD = 2;

export interface ToSolOptions {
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

/** The USDC to pay with: the largest holding of a source network's USDC worth at least $2, with its network. */
export function pickSource(held: readonly HeldRow[], notChainId = 0): { src: MoveSource; usd: number } | null {
  let best: { src: MoveSource; usd: number } | null = null;
  for (const r of held) {
    const id = CHAIN_KEY[r.chain];
    const src = MOVE_SOURCES.find((m) => m.chainId === id);
    if (!src || src.chainId === notChainId || !r.address || r.address.toLowerCase() !== src.usdc || !(r.value >= MIN_USD)) continue;
    if (!best || r.value > best.usd) best = { src, usd: r.value };
  }
  return best;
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
const state = { text: '', quote: null as CheckedMove | null, key: '', busy: '' as '' | 'pricing' | 'signing' | 'moving', note: '', timer: 0, seq: 0 };

/** The panel, or null when there is no USDC on another network to use. */
export function evmToSolanaPanel(o: ToSolOptions): HTMLElement | null {
  const dest = o.destChainId ?? SOLANA;
  const toSol = dest === SOLANA;
  const destName = o.destName ?? 'Solana';
  const pick = pickSource(o.held, dest);
  if (!pick || !o.provider) return null;
  const { src } = pick;
  const provider = o.provider;
  const maxUsd = Math.floor(pick.usd * 100) / 100;
  const box = el('div', 'wapp-xbuy');
  box.append(el('p', 'wapp__sub', `Pay with your ${maxUsd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} USDC on ${src.name}. No ${toSol ? 'SOL' : 'gas on ' + destName} needed${src.permit ? ', and no gas: you sign once' : `; your wallet pays a little ${src.native} for gas on ${src.name}`}.`));
  const amount = el('label', 'wapp-xbuy__amount');
  const input = el('input', 'wapp-xbuy__input');
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.placeholder = '0';
  input.setAttribute('aria-label', 'Amount in dollars');
  input.value = state.text;
  const max = el('button', 'wapp__chip wapp__chip--btn', `Max $${maxUsd.toFixed(2)}`);
  max.type = 'button';
  amount.append(el('span', '', '$'), input, max);
  const get = el('p', 'wapp-xbuy__get');
  const go = el('button', 'wapp__btn wapp__btn--primary wapp-xbuy__go');
  go.type = 'button';
  const note = el('p', 'wapp-xbuy__note');
  note.setAttribute('role', 'status');
  const draw = (): void => {
    const units = dollarUnits(state.text, src.decimals);
    const over = units !== null && Number(formatUnits(units, src.decimals, 2)) > maxUsd;
    const q = state.key === `${src.chainId}:${o.mint}:${units ?? ''}` ? state.quote : null;
    get.textContent = over
      ? `You have $${maxUsd.toFixed(2)}`
      : state.busy === 'pricing'
        ? 'Getting the price…'
        : q
          ? `You get ≈ ${formatUnits(q.expectedOut, o.decimals, 4)} ${o.symbol} (at least ${formatUnits(q.minOut, o.decimals, 4)})${q.feeUsd !== null ? ` · costs about $${q.feeUsd.toFixed(2)}, Aretia’s 0.58% included` : ''}`
          : '';
    go.textContent = state.busy === 'signing' ? 'Confirm in your wallet…' : state.busy === 'moving' ? 'Buying…' : `Buy ${o.symbol}`;
    go.disabled = !q || over || state.busy !== '';
    note.textContent = state.note || `Carried across by Relay (relay.link). The token arrives in your ${destName} wallet, usually within a minute.`;
  };
  const price = (): void => {
    window.clearTimeout(state.timer);
    state.quote = null;
    state.note = '';
    const units = dollarUnits(state.text, src.decimals);
    if (!units || Number(formatUnits(units, src.decimals, 2)) > maxUsd || Number(formatUnits(units, src.decimals, 2)) < MIN_USD) {
      state.busy = '';
      if (units && Number(formatUnits(units, src.decimals, 2)) < MIN_USD) state.note = `The smallest buy is $${MIN_USD}.`;
      return draw();
    }
    state.busy = 'pricing';
    draw();
    const mine = ++state.seq;
    const key = `${src.chainId}:${o.mint}:${units}`;
    state.timer = window.setTimeout(() => {
      void relayPost(toSol ? { action: 'buy-solana', originChainId: src.chainId, amount: units.toString(), user: o.evmUser, solanaRecipient: o.solanaUser, mint: o.mint } : { action: 'buy-token', originChainId: src.chainId, destinationChainId: dest, amount: units.toString(), user: o.evmUser, recipient: o.evmUser, token: o.mint })
        .then((data) => {
          if (mine !== state.seq) return;
          state.quote = checkMove(data, src, units, o.evmUser, { chainId: dest, currency: o.mint, recipient: toSol ? o.solanaUser : o.evmUser });
          state.key = key;
        })
        .catch((e: unknown) => {
          if (mine !== state.seq) return;
          state.note = e instanceof Error ? e.message : 'No price right now.';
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
          state.note = `${st.label === 'Approve' ? 'Approve USDC' : 'Confirm the buy'} in your wallet${of}…`;
          draw();
          const h = String(await provider.request({ method: 'eth_sendTransaction', params: [{ from: o.evmUser, to: st.to, data: st.data, value: '0x0' }] }));
          state.busy = 'moving';
          state.note = 'Waiting for it to confirm…';
          draw();
          if (!(await mined(src, h))) throw new Error(i === q.steps.length - 1 ? 'The buy did not confirm. Check your wallet before trying again.' : 'The approval did not confirm. Nothing was spent.');
        }
      }
      state.busy = 'moving';
      state.note = `Sent. Relay is buying ${o.symbol} for your ${destName} wallet…`;
      draw();
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        let st: ReturnType<typeof moveState> = 'pending';
        try {
          st = moveState(await relayPost({ action: 'status', requestId: q.requestId }));
        } catch {
          // keep waiting
        }
        if (st === 'refunded') throw new Error(`Relay could not finish and gave the USDC back on ${src.name}.`);
        if (st === 'failed') throw new Error('Relay reports a failure. Check your wallet; contact Relay support with this wallet address.');
        if (st === 'done') {
          state.note = `Done. ${o.symbol} is in your ${destName} wallet.`;
          state.text = '';
          state.quote = null;
          return;
        }
      }
      state.note = `Still on its way. ${o.symbol} will show in your ${destName} wallet when it arrives.`;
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
  box.append(amount, get, go, note);
  return box;
}
