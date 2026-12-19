/**
 * Add funds and Withdraw for perps, inside the app (bridge rules: src/swings/perps/bridge.ts).
 *
 * Deposit: the person's wallet sends USDC on Arbitrum to Hyperliquid's bridge (one transaction they approve; it needs a little ETH on
 * Arbitrum for gas). Hyperliquid credits the account that sent it in under a minute. Never less than 5 USDC, which would be lost.
 * Withdraw: free through Relay on mainnet (two signatures, no gas, no $1 fee); Hyperliquid's withdraw3 (less $1) only as the fallback and on testnet.
 * Aretia never holds the money: the wallet signs both, and the account on Hyperliquid is the wallet's own.
 */
import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid';
import { fromUnits, toUnits, walletUsdc, WITHDRAW_FEE_USDC, withdrawProblem, type BridgeNet } from '../swings/perps/bridge.js';
import { allowanceData, approveData, CCTP, cctpDepositProblem, depositForBurnData, maxFeeFor } from '../swings/perps/cctp.js';
import { checkSwap, formatAmount, GET_USDC_SOURCES, maxSellable, parseAmount, quoteBody, registryNames, settlerCheckCalls, swapProblem, type CheckedSwap, type SwapSource } from '../swings/perps/getUsdc.js';
import { ARB_TO_PERPS, checkMove, checkWithdraw, moveState, type CheckedMove } from '../swings/perps/relayMove.js';
import { formatUnits as moveUnits, MOVE_SOURCES, parseAmount as moveAmount, toSix, type MoveSource } from '../swings/perps/cctpSources.js';
import { EVM_NATIVE_ADDRESS } from '../swings/core/types.js';
import { eip1193Signer } from './walletPerpsTrade';
import { closeInsight, openInsight } from './walletInsights';
import { solanaAddress, solanaUsdc } from './walletPerpsSolana';
import { cctpSolanaPanel } from './walletPerpsCctpSolana';

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Puts the wallet on the bridge's network, adding Arbitrum One if the wallet does not know it. */
/** Moves from other networks go through Relay into perps (owner 2026-12-19); Circle's route is kept below, unused, as a fallback to switch back to. */
const VIA_RELAY = true as boolean;

async function onNetwork(provider: Eip1193, net: { chainHex: string; name: string; rpc: string; explorer: string; native?: string }): Promise<void> {
  const now = String(await provider.request({ method: 'eth_chainId' })).toLowerCase();
  if (now === net.chainHex) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: net.chainHex }] });
  } catch (e) {
    if ((e as { code?: number } | null)?.code !== 4902) throw e;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: net.chainHex, chainName: net.name, nativeCurrency: { name: net.native ?? 'Ether', symbol: net.native ?? 'ETH', decimals: 18 }, rpcUrls: [net.rpc], blockExplorerUrls: [net.explorer.replace(/tx\/$/, '')] }],
    });
  }
}

export interface FundsOptions {
  mode: 'mainnet' | 'testnet';
  account: string;
  provider: Eip1193;
  /** The Hyperliquid account's withdrawable USDC, when known. */
  available: number | null;
  tab?: 'deposit' | 'withdraw';
  /** Called after a deposit is sent or a withdrawal accepted, so the account is read again. */
  onDone?: () => void;
  /** One click: move everything (this wallet's USDC to perps, or perps' withdrawable USDC to this wallet) without the choices or a second confirm. */
  quick?: boolean;
  /** Opens on the amount step with this amount filled in (from the Transfer window). */
  amount?: string;
}

/** Opens the Add funds / Withdraw sheet. */
export function openFunds(o: FundsOptions): void {
  // Deposits go through Circle CCTP from Arbitrum (src/swings/perps/cctp.ts); withdrawals are Hyperliquid's withdraw3 to Arbitrum.
  const net = CCTP[o.mode];
  const balanceNet = { name: net.name, chainId: net.chainId, chainHex: net.chainHex, usdc: net.usdc, bridge: net.forwarder, rpc: net.rpc, explorer: net.explorer } satisfies BridgeNet;

  /** A read-only call on Arbitrum through the public node. */
  const call = async (to: string, data: string): Promise<string | null> => {
    try {
      const r = await fetch(net.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
      const j = (await r.json()) as { result?: string };
      return typeof j.result === 'string' ? j.result : null;
    } catch {
      return null;
    }
  };
  /** Waits for a transaction to be mined (read from the public node), up to two minutes. */
  const mined = async (hash: string): Promise<boolean> => {
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(net.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }) });
        const j = (await r.json()) as { result?: { status?: string } | null };
        if (j.result?.status) return j.result.status === '0x1';
      } catch {
        // try again
      }
      await new Promise((res) => setTimeout(res, 2000));
    }
    return false;
  };
  let tab = o.tab ?? 'deposit';
  const box = el('div', 'wpp-funds');
  const seg = el('div', 'wpp-tk__seg');
  const tabs = (['deposit', 'withdraw'] as const).map((t) => {
    const b = el('button', '', t === 'deposit' ? 'Add funds' : 'Withdraw');
    b.type = 'button';
    b.addEventListener('click', () => {
      tab = t;
      step = 'choose';
      swapOpen = false;
      moveOpen = false;
      solOpen = false;
      cardOpen = false;
      draw();
    });
    seg.append(b);
    return b;
  });
  const body = el('div', 'wpp-funds__body');
  box.append(seg, body);

  let walletUnits: bigint | null = null;
  let busy = false;
  void walletUsdc(balanceNet, o.account).then((u) => {
    walletUnits = u;
    if (tab === 'deposit') draw();
  });

  /** Native or token balance on the deposit network, or null when it cannot be read. */
  const balanceOf = async (s: SwapSource): Promise<bigint | null> => {
    try {
      const body =
        s.address === EVM_NATIVE_ADDRESS
          ? { jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [o.account, 'latest'] }
          : { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: s.address, data: '0x70a08231' + o.account.slice(2).toLowerCase().padStart(64, '0') }, 'latest'] };
      const r = await fetch(net.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = (await r.json()) as { result?: string };
      return typeof j.result === 'string' && /^0x[0-9a-fA-F]*$/.test(j.result) ? BigInt(j.result === '0x' ? 0 : j.result) : null;
    } catch {
      return null;
    }
  };
  let swapOpen = false;
  /** A JSON-RPC read on a source network's public node. */
  const rpcOn = async (src: MoveSource, method: string, params: unknown[]): Promise<unknown> => {
    const r = await fetch(src.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return ((await r.json()) as { result?: unknown }).result;
  };
  let moveOpen = false;
  /** USDC on Solana, moved by Circle straight into the perps balance (mainnet only). */
  let solOpen = false;
  const solOwner = o.mode === 'mainnet' ? solanaAddress() : null;
  let solUnits: bigint | null | undefined;
  if (solOwner) {
    void solanaUsdc(solOwner).then((u) => {
      solUnits = u;
      if (tab === 'deposit' && step === 'choose' && !busy) draw();
    });
  }
  /** Pay by card (Crossmint), shown only when the server has its keys. */
  let cardOpen = false;
  let cardCfg: Awaited<ReturnType<typeof import('./walletCardBuy').cardConfig>> = null;
  if (o.mode === 'mainnet') {
    void import('./walletCardBuy').then((c) => c.cardConfig()).then((cfg) => {
      cardCfg = cfg;
      if (cfg && tab === 'deposit' && !busy && !moveOpen && !swapOpen && !cardOpen) draw();
    });
  }
  /** The network the suggestion card picked, so the move panel opens on it with the full amount. */
  let movePreset: MoveSource | null = null;
  /** After a move lands, fill the deposit amount so one more tap adds it. */
  let prefill = false;
  /** Each tab opens on its choices (where the money comes from, or where it goes); "amount" is the transfer between this wallet and perps. */
  let step: 'choose' | 'amount' = o.quick || o.amount ? 'amount' : 'choose';
  let presetAmount = o.amount ?? null;
  /** Quick mode: start the move by itself once the full amount is known; the button the person pressed was the confirmation. */
  let autoGo = o.quick === true;
  let skipConfirm = false;
  /** USDC this wallet holds on the other networks, read once when the sheet opens (mainnet only). */
  const otherBal = new Map<number, bigint | null>();
  const readOther = async (src: MoveSource): Promise<void> => {
    let b: bigint | null;
    try {
      const r = await rpcOn(src, 'eth_call', [{ to: src.usdc, data: '0x70a08231' + o.account.slice(2).toLowerCase().padStart(64, '0') }, 'latest']);
      b = typeof r === 'string' && /^0x[0-9a-fA-F]+$/.test(r) ? BigInt(r) : null;
    } catch {
      b = null;
    }
    otherBal.set(src.chainId, b);
  };
  const othersRead: Promise<void> = o.mode === 'mainnet' ? Promise.all(MOVE_SOURCES.map(readOther)).then(() => undefined) : Promise.resolve();
  /** The other network with the most USDC, in USDC's 6 decimals. */
  const bestOther = (): { s: MoveSource; six: bigint } | null => {
    let best: { s: MoveSource; six: bigint } | null = null;
    for (const s of MOVE_SOURCES) {
      const six = toSix(otherBal.get(s.chainId) ?? 0n, s.decimals);
      if (six > 0n && (!best || six > best.six)) best = { s, six };
    }
    return best;
  };

  /** Aretia's door to Relay (it holds the key and fixes where the money goes). */
  const relayPost = async (payload: unknown): Promise<unknown> => {
    const res = await fetch('/api/relay-move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const data = (await res.json().catch(() => null)) as { message?: string } | null;
    if (!res.ok) throw new Error(data?.message ?? 'Relay could not be reached. Try again shortly.');
    return data;
  };
  const minedOn = async (src: MoveSource, hash: string): Promise<boolean> => {
    for (let i = 0; i < 90; i++) {
      try {
        const res = (await rpcOn(src, 'eth_getTransactionReceipt', [hash])) as { status?: string } | null;
        if (res?.status) return res.status === '0x1';
      } catch {
        // try again
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  };

  /**
   * Move USDC from Ethereum, Base or Polygon into the perps balance.
   * Circle CCTP from that network straight into the perps balance (cctpSources.ts). Mainnet only.
   */
  function movePanel(): HTMLElement {
    const wrap = el('div', 'wpp-funds__swap');
    let source = movePreset ?? bestOther()?.s ?? MOVE_SOURCES[0]!;
    const balances = otherBal;
    let fee: bigint | null = null;
    let feeFor = '';
    let moving = false;
    /** BNB Chain: Relay's checked quote for the amount typed. */
    let relayQuote: CheckedMove | null = null;

    const chips = el('div', 'wpp-funds__swap-chips');
    const amountWrap = el('label', 'wpp-funds__swap-amount');
    const input = el('input', 'wapp__input');
    input.inputMode = 'decimal';
    input.placeholder = '0';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'USDC to move');
    const unit = el('span', 'wpp-funds__swap-unit', 'USDC');
    const maxBtn = el('button', 'wpp-tk__chip', 'Max');
    maxBtn.type = 'button';
    amountWrap.append(input, unit, maxBtn);
    const have = el('p', 'wpp-funds__have');
    const out = el('p', 'wpp-funds__swap-out');
    const go = el('button', 'wpp-tk__go is-funds-go');
    go.type = 'button';
    const note = el('p', 'wpp-tk__status');
    note.setAttribute('role', 'status');
    const small = el('p', 'wpp-funds__have', 'Moved as native USDC, straight into your perps balance.');

    const paintChips = (): void => {
      chips.replaceChildren(
        ...MOVE_SOURCES.map((s) => {
          const b = el('button', 'wpp-tk__chip', s.name);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(s === source));
          b.addEventListener('click', () => {
            if (moving) return;
            source = s;
            input.value = '';
            paintChips();
            refresh();
          });
          return b;
        }),
      );
    };
    const refresh = (): void => {
      const bal = balances.get(source.chainId);
      have.textContent = bal === undefined ? `Reading your USDC on ${source.name}…` : bal === null ? `Your USDC on ${source.name} could not be read.` : `${moveUnits(bal, source.decimals)} USDC on ${source.name}`;
      const amount = moveAmount(input.value, source.decimals);
      let why: string | null = null;
      if (input.value.trim()) {
        if (amount === null) why = 'Enter an amount.';
        else if (bal != null && amount > bal) why = `You have ${moveUnits(bal, source.decimals)} USDC on ${source.name}.`;
        else if (toSix(amount, source.decimals) < 1_000_000n) why = 'Move at least 1 USDC.';
      }
      const key = `${source.chainId}:${amount ?? ''}`;
      // Every network goes through Relay now (owner 2026-12-19): Ethereum, Base and Polygon by one signature, no gas; BNB Chain with a little BNB.
      if (VIA_RELAY) {
        if (key !== feeFor) relayQuote = null;
        const q = relayQuote;
        out.textContent = why ?? (q ? `About ${moveUnits(q.expectedOut, 6)} USDC arrives in perps (at least ${moveUnits(q.minOut, 6)})${q.feeUsd !== null ? `, fee about ${usd(q.feeUsd)}` : ''}. ${source.relay ? ' Free: the first time you approve once (Aretia gives the BNB for it), then you only sign.' : ' You only sign: no gas needed.'} Moved by Relay (relay.link).` : amount ? 'Asking Relay…' : '');
        go.textContent = moving ? 'Moving…' : amount && !why ? `Move ${moveUnits(toSix(amount, source.decimals), 6)} USDC to perps` : 'Move USDC';
        go.disabled = moving || !!why || !amount || !q;
        if (!why && amount && key !== feeFor && !moving) {
          feeFor = key;
          const src = source;
          void relayPost({ originChainId: src.chainId, amount: amount.toString(), user: o.account })
            .then((data) => {
              if (feeFor !== key) return;
              relayQuote = checkMove(data, { ...src, permit: true }, amount, o.account);
              refresh();
            })
            .catch((e: unknown) => {
              if (feeFor !== key) return;
              out.textContent = e instanceof Error ? e.message : 'Relay has no price right now.';
            });
        }
        return;
      }
      if (key !== feeFor) fee = null;
      out.textContent = why ?? (amount && fee !== null ? `About ${moveUnits(amount > fee ? amount - fee : 0n, 6)} USDC arrives in perps. Circle's fee is at most ${usd(Number(moveUnits(fee, 6, 6)))}; your wallet also pays a little ${source.native} for gas on ${source.name}.` : amount ? 'Reading the transfer fee…' : '');
      go.textContent = moving ? 'Moving…' : amount && !why ? `Move ${moveUnits(amount, 6)} USDC to perps` : 'Move USDC';
      go.disabled = moving || !!why || !amount || fee === null;
      if (!why && amount && key !== feeFor && !moving) {
        feeFor = key;
        const net = source.net;
        void maxFeeFor(net, amount).then((f) => {
          if (feeFor !== key) return;
          fee = f.maxFee;
          refresh();
        });
      }
    };
    input.addEventListener('input', refresh);
    maxBtn.addEventListener('click', () => {
      const bal = balances.get(source.chainId);
      if (bal) input.value = moveUnits(bal, source.decimals, 6);
      refresh();
    });
    go.addEventListener('click', () => {
      const src = source;
      const amount = moveAmount(input.value, src.decimals);
      if (!amount || moving) return;
      moving = true;
      note.textContent = '';
      refresh();
      void (async (): Promise<void> => {
        if (VIA_RELAY) {
          const q = relayQuote;
          if (!q) throw new Error('No price from Relay yet.');
          await onNetwork(o.provider, { ...src.net, name: src.name, chainHex: '0x' + src.chainId.toString(16), rpc: src.rpc, explorer: src.explorer });
          for (const [i, st] of q.steps.entries()) {
            const of = q.steps.length > 1 ? ` (${i + 1} of ${q.steps.length})` : '';
            if (st.kind === 'sign') {
              note.textContent = `Sign in your wallet${of}. This is not a transaction and costs no gas.`;
              const signature = String(await o.provider.request({ method: 'eth_signTypedData_v4', params: [o.account, JSON.stringify(st.typed)] }));
              await relayPost({ action: 'permit', signature, body: st.post.body, endpoint: st.post.endpoint });
              continue;
            }
            if (st.label === 'Approve' && src.chainId === 56) {
              // Free on BNB Chain too (owner 2026-12-19): with no BNB for this one-time approval, Aretia sends a tiny amount for it.
              const bal = BigInt(String(await rpcOn(src, 'eth_getBalance', [o.account, 'latest'])));
              if (bal < 10_000_000_000_000n) {
                note.textContent = 'Getting a tiny bit of BNB from Aretia for the one-time approval (free)…';
                const res = await fetch('/api/bnb-gas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: o.account }) });
                const b = (await res.json().catch(() => null)) as { hash?: string; message?: string } | null;
                if (!res.ok || !b?.hash) throw new Error(b?.message ?? 'Aretia could not send BNB for the approval. Add a little BNB and try again.');
                if (!(await minedOn(src, b.hash))) throw new Error('The BNB for the approval did not arrive in time. Try again in a minute.');
              }
            }
            note.textContent = `${st.label === 'Approve' ? 'Approve USDC' : 'Confirm the move'} in your wallet${of}…`;
            const h = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: st.to, data: st.data, value: '0x0' }] }));
            note.textContent = 'Waiting for it to confirm…';
            if (!(await minedOn(src, h))) throw new Error(i === q.steps.length - 1 ? 'The move did not confirm. Check your wallet before trying again.' : 'The approval did not confirm. Nothing was moved.');
          }
          note.textContent = 'Sent. Relay is moving it into your perps balance (usually under a minute)…';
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
              note.textContent = 'Done. It is in your perps balance.';
              input.value = '';
              relayQuote = null;
              feeFor = '';
              otherBal.set(src.chainId, null);
              void readOther(src).then(refresh);
              o.onDone?.();
              return;
            }
          }
          note.textContent = 'Still moving. It will show in your perps balance when it arrives.';
          return;
        }
        const net = src.net;
        await onNetwork(o.provider, net);
        // 1. Let Circle's TokenMessenger take the amount (skipped when it already may).
        const allowed = (await rpcOn(src, 'eth_call', [{ to: net.usdc, data: allowanceData(net, o.account) }, 'latest'])) as string | null;
        if (typeof allowed !== 'string' || BigInt(allowed === '0x' ? 0 : allowed) < amount) {
          note.textContent = 'Step 1 of 2: approve USDC in your wallet…';
          const h = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: net.usdc, data: approveData(net, amount), value: '0x0' }] }));
          note.textContent = 'Step 1 of 2: waiting for the approval to confirm…';
          if (!(await minedOn(src, h))) throw new Error('The approval did not confirm. Nothing was moved.');
        }
        // 2. The burn, with the fee cap from Circle's live quote for this exact amount.
        const { maxFee } = await maxFeeFor(net, amount);
        note.textContent = 'Step 2 of 2: confirm the move in your wallet…';
        const h = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: net.tokenMessenger, data: depositForBurnData(net, o.account, amount, maxFee), value: '0x0' }] }));
        note.textContent = 'Waiting for it to confirm…';
        if (!(await minedOn(src, h))) throw new Error('The move did not confirm. Check your wallet before trying again.');
        note.textContent = `Sent. It reaches your perps balance in about a minute. ${src.explorer}${h}`;
        input.value = '';
        otherBal.set(src.chainId, null);
        void readOther(src).then(refresh);
        o.onDone?.();
      })()
        .catch((e: unknown) => {
          const m = e instanceof Error ? e.message : String(e ?? '');
          note.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled in your wallet. Nothing was moved.' : `Not moved: ${m.slice(0, 200)}`;
        })
        .finally(() => {
          moving = false;
          refresh();
        });
    });

    paintChips();
    wrap.append(el('strong', 'wpp-funds__swap-title', 'Move USDC from another network'), chips, amountWrap, have, out, go, note, small);
    void othersRead.then(refresh);
    if (movePreset) {
      const bal = otherBal.get(movePreset.chainId);
      if (bal) input.value = moveUnits(bal, movePreset.decimals, 6);
      movePreset = null;
    }
    refresh();
    return wrap;
  }

  /**
   * Get USDC: swap ETH or USDT this wallet holds on the deposit network into USDC, right here, then add it. Checked by getUsdc.ts.
   * Mainnet only (0x does not serve the test network).
   */
  function swapPanel(): HTMLElement {
    const wrap = el('div', 'wpp-funds__swap');
    let source = GET_USDC_SOURCES[0]!;
    const balances = new Map<string, bigint | null>();
    let checked: CheckedSwap | null = null;
    let quoteFor = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let swapping = false;

    const chips = el('div', 'wpp-funds__swap-chips');
    const amountWrap = el('label', 'wpp-funds__swap-amount');
    const input = el('input', 'wapp__input');
    input.inputMode = 'decimal';
    input.placeholder = '0';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Amount to swap');
    const unit = el('span', 'wpp-funds__swap-unit', source.symbol);
    const maxBtn = el('button', 'wpp-tk__chip', 'Max');
    maxBtn.type = 'button';
    amountWrap.append(input, unit, maxBtn);
    const have = el('p', 'wpp-funds__have');
    const out = el('p', 'wpp-funds__swap-out');
    const go = el('button', 'wpp-tk__go is-funds-go');
    go.type = 'button';
    const note = el('p', 'wpp-tk__status');
    note.setAttribute('role', 'status');

    const paintChips = (): void => {
      chips.replaceChildren(
        ...GET_USDC_SOURCES.map((s) => {
          const b = el('button', 'wpp-tk__chip', s.symbol);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(s === source));
          b.addEventListener('click', () => {
            source = s;
            unit.textContent = s.symbol;
            input.value = '';
            paintChips();
            refresh();
          });
          return b;
        }),
      );
    };
    const refresh = (): void => {
      const bal = balances.get(source.symbol);
      have.textContent = bal === undefined ? `Reading your ${source.symbol}…` : bal === null ? `Your ${source.symbol} could not be read.` : `${formatAmount(bal, source.decimals)} ${source.symbol} in this wallet`;
      const amount = parseAmount(input.value, source.decimals);
      const why = input.value.trim() ? swapProblem(amount, bal ?? null, source) : null;
      const key = `${source.symbol}:${amount ?? ''}`;
      if (key !== quoteFor) {
        checked = null;
        out.textContent = '';
      }
      if (why) out.textContent = why;
      go.textContent = swapping ? 'Waiting for your wallet…' : checked ? `Swap for ${formatAmount(checked.expectedOut, 6, 2)} USDC` : 'Swap to USDC';
      go.disabled = swapping || !checked || !!why;
      clearTimeout(timer);
      if (!why && amount !== null && key !== quoteFor && !swapping) {
        out.textContent = 'Finding the best price…';
        timer = setTimeout(() => void getQuote(amount, key), 450);
      }
    };
    const getQuote = async (amount: bigint, key: string): Promise<void> => {
      quoteFor = key;
      try {
        const res = await fetch('/api/swings-0x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(quoteBody(source, net.usdc, amount, o.account)) });
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        if (!res.ok) throw new Error(data?.message ?? 'No price right now. Try again shortly.');
        const c = checkSwap(data, source, net.usdc, amount, o.account);
        if (quoteFor !== key) return;
        checked = c;
        out.textContent = `You get about ${formatAmount(c.expectedOut, 6, 2)} USDC (at least ${formatAmount(c.minOut, 6, 2)}).`;
      } catch (e) {
        if (quoteFor !== key) return;
        checked = null;
        out.textContent = e instanceof Error ? e.message : 'No price right now.';
      }
      refresh();
    };
    input.addEventListener('input', refresh);
    maxBtn.addEventListener('click', () => {
      const bal = balances.get(source.symbol);
      if (bal) input.value = formatAmount(maxSellable(source, bal), source.decimals, source.decimals);
      refresh();
    });
    go.addEventListener('click', () => {
      const c = checked;
      if (!c || swapping) return;
      swapping = true;
      note.textContent = '';
      refresh();
      void (async (): Promise<void> => {
        await onNetwork(o.provider, net);
        // The Settler must be 0x's genuine one, confirmed on the network, or nothing is sent.
        const reads = await Promise.all(settlerCheckCalls().map((r) => call(r.to, r.data)));
        if (!reads.some((r) => registryNames(r, c.settler))) throw new Error('The swap contract could not be confirmed as 0x\'s, so nothing was sent.');
        if (c.approval) {
          note.textContent = `Approve ${source.symbol} in your wallet…`;
          const a = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, ...c.approval, value: '0x0' }] }));
          note.textContent = 'Waiting for the approval to confirm…';
          if (!(await mined(a))) throw new Error('The approval did not confirm. Nothing was swapped.');
        }
        note.textContent = 'Confirm the swap in your wallet…';
        const h = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, ...c.swap }] }));
        note.textContent = 'Swapping…';
        if (!(await mined(h))) throw new Error('The swap did not confirm. Check your wallet before trying again.');
        note.textContent = 'Done. Your USDC is ready to add.';
        input.value = '';
        quoteFor = '';
        checked = null;
        walletUnits = await walletUsdc(balanceNet, o.account);
        swapOpen = false;
        draw();
      })()
        .catch((e: unknown) => {
          const m = e instanceof Error ? e.message : String(e ?? '');
          note.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled in your wallet. Nothing was swapped.' : `Not swapped: ${m.slice(0, 200)}`;
        })
        .finally(() => {
          swapping = false;
          refresh();
        });
    });

    paintChips();
    wrap.append(el('strong', 'wpp-funds__swap-title', 'Swap to USDC'), chips, amountWrap, have, out, go, note);
    for (const s of GET_USDC_SOURCES) {
      void balanceOf(s).then((b) => {
        balances.set(s.symbol, b);
        refresh();
      });
    }
    refresh();
    return wrap;
  }

  void othersRead.then(() => {
    if (tab === 'deposit' && !busy && !moveOpen && !swapOpen) draw();
  });

  /** One choice in the list: a title, a line under it, and what a tap does. */
  const option = (title: string, sub: string, onPick: () => void, primary = false): HTMLButtonElement => {
    const b = el('button', `wpp-funds__opt${primary ? ' is-primary' : ''}`);
    b.type = 'button';
    b.append(el('strong', '', title), el('span', '', sub), el('i', '', '›'));
    b.addEventListener('click', onPick);
    return b;
  };
  /** Leaves this sheet for one of the app's own screens (Deposit's address and QR code, Pay's cash out). */
  const handOff = (go: () => void): void => {
    closeInsight();
    window.setTimeout(go, 60);
  };
  const toAmount = (): void => {
    step = 'amount';
    draw();
  };

  function drawChoices(): void {
    if (tab === 'deposit') {
      const ready = walletUnits === null ? 'Reading your USDC…' : walletUnits === 0n ? 'No USDC in this wallet yet' : `${usd(Number(fromUnits(walletUnits)))} USDC ready to add`;
      const solHas = typeof solUnits === 'bigint' && solUnits >= 5_000_000n;
      // One clear way in first, picked from where this person's money actually is; every other way waits behind "Other ways",
      // so the sheet never asks someone to choose between five routes they do not understand.
      const arbHas = walletUnits !== null && walletUnits >= 5_000_000n;
      const fromWallet = (): HTMLButtonElement => option('From this wallet', ready, toAmount, true);
      const fromSolana = (primary: boolean): HTMLButtonElement | null =>
        solOwner
          ? option('From your Solana USDC', solUnits === undefined ? 'Reading your USDC on Solana…' : solUnits === null ? 'Straight into perps, fee about $0.25' : `${usd(Number(solUnits) / 1e6)} USDC on Solana · fee about $0.25`, () => {
              solOpen = true;
              step = 'amount';
              draw();
            }, primary)
          : null;
      const fromOutside = (primary: boolean): HTMLButtonElement => option('Send USDC from an exchange', 'Get your address, then add it here', () => handOff(() => document.querySelector<HTMLElement>('[data-dash-deposit]')?.click()), primary);
      const card = o.mode === 'mainnet' && cardCfg ? option('Pay by card', 'Debit or credit card, Apple Pay, Google Pay', () => {
        cardOpen = true;
        step = 'amount';
        draw();
      }, true) : null;
      // USDC already on another network (BNB Chain, Ethereum, Polygon…): say where and how much, and bring it in with one tap.
      const other = o.mode === 'mainnet' ? bestOther() : null;
      const otherHas = other !== null && other.six >= 1_000_000n;
      const fromOther = (): HTMLButtonElement => option(`Move ${usd(Number(moveUnits(other!.six, 6, 2)))} USDC from ${other!.s.name}`, `Already in your wallet on ${other!.s.name}. Fee shown before you move.`, () => {
        movePreset = other!.s;
        moveOpen = true;
        step = 'amount';
        draw();
      }, true);
      const best: HTMLButtonElement = arbHas ? fromWallet() : card ?? (otherHas ? fromOther() : solHas ? (fromSolana(true) ?? fromOutside(true)) : fromOutside(true));
      body.append(el('p', 'wpp-funds__lead', 'Add money to trade'), best);
      const more: HTMLButtonElement[] = [];
      if (!arbHas && walletUnits !== null && walletUnits > 0n) more.push(option('From this wallet', ready, toAmount));
      if (best.textContent?.startsWith('From your Solana') !== true && solOwner) { const s = fromSolana(false); if (s) more.push(s); }
      if (best.textContent?.startsWith('Send USDC') !== true) more.push(fromOutside(false));
      if (o.mode === 'mainnet') {
        more.push(
          option('Swap ETH or USDT to USDC', 'Use other coins in this wallet', () => {
            swapOpen = true;
            step = 'amount';
            draw();
          }),
          option('Move USDC from another network', `From ${MOVE_SOURCES.filter((x) => x.name !== 'Base').map((x) => x.name).join(', ')}`, () => {
            moveOpen = true;
            step = 'amount';
            draw();
          }),
        );
      }
      if (more.length) {
        const box = el('details', 'wpp-funds__more');
        box.append(el('summary', '', 'Other ways'), ...more);
        body.append(box);
      }
      return;
    }
    body.append(
      el('p', 'wpp-funds__lead', 'Where should the money go?'),
      option('To this wallet', o.available === null ? 'Reading your perps account…' : `${usd(o.available)} you can withdraw`, toAmount, true),
      option('Cash out to your bank', 'Turn USDC in this wallet into cash', () => handOff(() => document.querySelector<HTMLElement>('[data-dash-withdraw]')?.click())),
    );
  }

  function draw(): void {
    tabs.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (tab === 'deposit'))));
    body.replaceChildren();
    if (prefill) step = 'amount';
    if (step === 'choose' && !busy) {
      drawChoices();
      return;
    }
    if (solOpen && solOwner) {
      const back = el('button', 'wpp-funds__back', '‹ Other ways');
      back.type = 'button';
      back.addEventListener('click', () => {
        step = 'choose';
        solOpen = false;
        draw();
      });
      body.append(
        back,
        cctpSolanaPanel({
          account: o.account,
          owner: solOwner,
          balance: solUnits ?? null,
          onArrived: () => {
            void solanaUsdc(solOwner).then((u) => (solUnits = u));
            o.onDone?.();
          },
        }),
      );
      return;
    }
    const amountWrap = el('label', 'wpp-funds__amount');
    const cur = el('span', 'wpp-tk__cur', '$');
    const input = el('input', 'wapp__input');
    input.inputMode = 'decimal';
    input.placeholder = '0';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Amount in USDC');
    amountWrap.append(cur, input);
    const have = el('p', 'wpp-funds__have');
    const max = el('button', 'wpp-tk__chip', 'Max');
    max.type = 'button';
    const problem = el('p', 'wpp-tk__problem');
    const go = el('button', 'wpp-tk__go');
    go.type = 'button';
    const status = el('p', 'wpp-tk__status');
    status.setAttribute('role', 'status');

    if (tab === 'deposit') {
      have.textContent = walletUnits === null ? `Reading your USDC…` : walletUnits === 0n
            ? // Nothing to add yet: point to the swap below rather than naming a network.
              'No USDC in this wallet yet. Swap some below, or send USDC to this address.'
            : `${usd(Number(fromUnits(walletUnits)))} USDC in this wallet`;
      max.addEventListener('click', () => {
        if (walletUnits !== null) input.value = fromUnits(walletUnits);
        input.dispatchEvent(new Event('input'));
      });
      if (prefill && walletUnits) {
        prefill = false;
        input.value = fromUnits(walletUnits);
        queueMicrotask(() => input.dispatchEvent(new Event('input')));
      }

    } else {
      have.textContent = o.available === null ? 'Reading your perps account…' : `${usd(o.available)} you can withdraw`;
      max.addEventListener('click', () => {
        if (o.available !== null) input.value = String(Math.floor(o.available * 100) / 100);
        input.dispatchEvent(new Event('input'));
      });

    }
    const head = el('div', 'wpp-funds__head');
    head.append(have, max);
    // One suggestion first: if the USDC is on another network, say where and bring it here with one tap.
    if (tab === 'deposit' && o.mode === 'mainnet' && !moveOpen && walletUnits !== null && walletUnits < 5_000_000n) {
      const best = bestOther();
      if (best && best.six >= 5_000_000n) {
        const card = el('button', 'wpp-funds__suggest');
        card.type = 'button';
        card.append(
          el('strong', '', `You have ${usd(Number(moveUnits(best.six, 6, 2)))} USDC on ${best.s.name}`),
          el('span', '', 'Bring it into perps for free, no gas needed.'),
        );
        card.addEventListener('click', () => {
          movePreset = best.s;
          moveOpen = true;
          draw();
        });
        body.append(card);
      }
    }
    body.append(amountWrap, head, problem, go, status);
    if (!busy) {
      const back = el('button', 'wpp-funds__back', '‹ Other ways');
      back.type = 'button';
      back.addEventListener('click', () => {
        step = 'choose';
        swapOpen = false;
        moveOpen = false;
        solOpen = false;
        cardOpen = false;
        draw();
      });
      body.prepend(back);
    }
    // Holding ETH or USDT instead of USDC: swap it here, without leaving the sheet.
    if (tab === 'deposit' && o.mode === 'mainnet' && cardCfg) {
      // Pay by card: the simplest way in for someone with no crypto yet.
      if (cardOpen) {
        const host = el('div');
        body.replaceChildren(host);
        const cfg = cardCfg;
        void import('./walletCardBuy').then((c) =>
          host.replaceWith(
            c.cardPanel({
              account: o.account,
              provider: o.provider,
              cfg,
              onArrived: () => {
                void walletUsdc(balanceNet, o.account).then((u) => {
                  walletUnits = u;
                  cardOpen = false;
                  prefill = true;
                  draw();
                });
              },
              onClose: () => {
                cardOpen = false;
                draw();
              },
            }),
          ),
        );
        return;
      }
      const card = el('button', 'wpp-funds__card-open');
      card.type = 'button';
      card.append(el('strong', '', 'Pay by card'), el('span', '', 'Debit or credit card, Apple Pay, Google Pay'));
      card.addEventListener('click', () => {
        cardOpen = true;
        draw();
      });
      body.prepend(card);
    }
    if (tab === 'deposit' && o.mode === 'mainnet') {
      if (swapOpen) body.append(swapPanel());
      else {
        const open = el('button', 'wpp-funds__swap-open', 'Have ETH or USDT? Swap it to USDC');
        open.type = 'button';
        open.addEventListener('click', () => {
          swapOpen = true;
          draw();
        });
        body.append(open);
      }
      // USDC on Ethereum, Base or Polygon: move it into perps through Circle.
      if (moveOpen) body.append(movePanel());
      else {
        const open = el('button', 'wpp-funds__swap-open', 'Have USDC on another network? Move it here');
        open.type = 'button';
        open.addEventListener('click', () => {
          moveOpen = true;
          draw();
        });
        body.append(open);
      }
    }

    function check(): void {
      const units = toUnits(input.value);
      const why = tab === 'deposit' ? cctpDepositProblem(units, walletUnits) : withdrawProblem(units, o.available, o.mode === 'mainnet');
      problem.textContent = input.value.trim() ? why ?? '' : '';
      const amt = units === null ? '' : ` ${fromUnits(units)} USDC`;
      go.textContent = busy ? (tab === 'deposit' ? 'Waiting for your wallet…' : 'Waiting for your signature…') : tab === 'deposit' ? `Add${amt}` : `Withdraw${amt}`;
      go.disabled = busy || why !== null;
      go.className = 'wpp-tk__go is-funds-go';
    }
    // The box is as wide as the figure, so the $ and the number stay centred together.
    const fit = (): void => void (input.size = Math.max(1, (input.value || input.placeholder).length));
    input.addEventListener('input', () => {
      fit();
      check();
    });
    fit();
    check();
    if (presetAmount !== null) {
      input.value = presetAmount;
      presetAmount = null;
      queueMicrotask(() => input.dispatchEvent(new Event('input')));
    }

    queueMicrotask(() => {
      if (!autoGo || busy) return;
      const all = tab === 'deposit' ? (walletUnits === null ? null : fromUnits(walletUnits)) : o.available === null ? null : String(Math.floor(o.available * 100) / 100);
      if (all === null) return; // not read yet: the next draw tries again
      autoGo = false;
      input.value = all;
      input.dispatchEvent(new Event('input'));
      if (go.disabled) return; // the reason is shown under the amount
      skipConfirm = true;
      go.click();
    });

    go.addEventListener('click', () => {
      const units = toUnits(input.value);
      if (busy || units === null) return;
      const amount = fromUnits(units);
      const sure =
        skipConfirm ||
        (tab === 'deposit'
          ? window.confirm(`Add ${amount} USDC from this wallet to your perps account? You only sign: no ETH or gas is needed. Relay's small fee is taken from the amount.`)
          : o.mode === 'mainnet'
            ? window.confirm(`Withdraw ${amount} USDC from your perps account to this wallet on Arbitrum? You only sign twice: no gas and no withdrawal fee. Relay's tiny fee (about a cent) is taken from the amount.`)
            : window.confirm(`Withdraw ${amount} USDC from your perps account to this wallet? You receive about ${fromUnits(units - BigInt(WITHDRAW_FEE_USDC) * 1_000_000n)} USDC after the ${WITHDRAW_FEE_USDC} fee.`));
      skipConfirm = false;
      if (!sure) return;
      busy = true;
      status.textContent = '';
      check();
      const run = async (): Promise<string> => {
        if (tab === 'deposit' && o.mode === 'mainnet') {
          // Free for the person (owner 2026-12-19): one signature, Relay pays the gas and takes a small fee from the amount. Circle's
          // route below stays only for when Relay offers no signature-only move.
          let q: CheckedMove | null;
          try {
            status.textContent = 'Getting the best route…';
            q = checkMove(await relayPost({ originChainId: 42161, amount: units.toString(), user: o.account }), ARB_TO_PERPS, units, o.account);
          } catch {
            q = null;
          }
          if (q && q.steps.length > 0 && q.steps.every((st) => st.kind === 'sign')) {
            await onNetwork(o.provider, net);
            for (const st of q.steps) {
              if (st.kind !== 'sign') continue;
              status.textContent = 'Sign in your wallet. This is not a transaction and costs no gas.';
              const signature = String(await o.provider.request({ method: 'eth_signTypedData_v4', params: [o.account, JSON.stringify(st.typed)] }));
              await relayPost({ action: 'permit', signature, body: st.post.body });
            }
            status.textContent = `Signed. Relay is moving about ${moveUnits(q.expectedOut, 6)} USDC into your perps balance…`;
            for (let i = 0; i < 90; i++) {
              await new Promise((r) => setTimeout(r, 4000));
              let ms: ReturnType<typeof moveState> = 'pending';
              try {
                ms = moveState(await relayPost({ action: 'status', requestId: q.requestId }));
              } catch {
                // keep waiting
              }
              if (ms === 'done') return 'Done. It is in your perps balance.';
              if (ms === 'refunded') throw new Error('Relay could not finish and gave the USDC back on Arbitrum.');
              if (ms === 'failed') throw new Error('Relay reports a failure. Check your wallet; contact Relay support with this wallet address.');
            }
            return 'Still moving. It will show in your perps balance when it arrives.';
          }
          status.textContent = '';
        }
        if (tab === 'deposit') {
          await onNetwork(o.provider, net);
          // 1. Let Circle's TokenMessenger take the amount (skipped when it already may).
          const allowed = await call(net.usdc, allowanceData(net, o.account));
          if (allowed === null || BigInt(allowed === '0x' ? 0 : allowed) < units) {
            status.textContent = 'Step 1 of 2: approve USDC in your wallet…';
            const approveHash = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: net.usdc, data: approveData(net, units), value: '0x0' }] }));
            status.textContent = 'Step 1 of 2: waiting for the approval to confirm…';
            if (!(await mined(approveHash))) throw new Error('The approval did not confirm. Nothing was sent; try again.');
          }
          // 2. The transfer itself, with the fee cap from Circle's live quote.
          const { maxFee } = await maxFeeFor(net, units);
          status.textContent = 'Step 2 of 2: confirm the transfer in your wallet…';
          const hash = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: net.tokenMessenger, data: depositForBurnData(net, o.account, units, maxFee), value: '0x0' }] }));
          return `Sent. It reaches your perps account in about a minute. ${net.explorer}${hash}`;
        }
        if (o.mode === 'mainnet') {
          // Free withdrawals (owner 2026-12-19): instead of Hyperliquid's withdraw3 and its $1 fee, Relay buys the perps USDC for Arbitrum
          // USDC. Two signatures, no gas: a nonce mapping for Relay, then a Hyperliquid send of the amount to Relay with that nonce.
          let w: ReturnType<typeof checkWithdraw> | null;
          try {
            status.textContent = 'Getting the best route…';
            w = checkWithdraw(await relayPost({ action: 'withdraw', amount: units.toString(), user: o.account }), units, o.account);
          } catch (e) {
            if (e instanceof Error && /Nothing was sent/.test(e.message)) throw e;
            w = null;
          }
          if (w) {
            const chainId = Number(w.typed.domain.chainId);
            if (Number.isSafeInteger(chainId) && chainId > 0) {
              try {
                await o.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chainId.toString(16)}` }] });
              } catch {
                // the wallet may sign anyway
              }
            }
            status.textContent = 'Signature 1 of 2: sign in your wallet. This is not a transaction and costs no gas.';
            const signature = String(await o.provider.request({ method: 'eth_signTypedData_v4', params: [o.account, JSON.stringify(w.typed)] }));
            await relayPost({ action: 'authorize', signature, body: w.authBody });
            status.textContent = 'Signature 2 of 2: sign the send to Relay in your wallet. No gas.';
            const nonce = w.send.nonce;
            const sender = new ExchangeClient({ transport: new HttpTransport({ isTestnet: false }), wallet: eip1193Signer(o.provider, o.account), nonceManager: () => nonce });
            await sender.sendAsset({ destination: w.send.destination, sourceDex: '', destinationDex: '', token: w.send.token, amount: w.send.amount, fromSubAccount: '' });
            status.textContent = `Sent. Relay is paying about ${moveUnits(w.expectedOut, 6)} USDC to this wallet on Arbitrum…`;
            for (let i = 0; i < 90; i++) {
              await new Promise((r) => setTimeout(r, 4000));
              let ms: ReturnType<typeof moveState> = 'pending';
              try {
                ms = moveState(await relayPost({ action: 'status', requestId: w.requestId }));
              } catch {
                // keep waiting
              }
              if (ms === 'done') return `Done. About ${moveUnits(w.expectedOut, 6)} USDC is in this wallet on Arbitrum.`;
              if (ms === 'refunded') throw new Error('Relay could not finish and gave the USDC back to your perps balance.');
              if (ms === 'failed') throw new Error('Relay reports a failure. Contact Relay support with this wallet address.');
            }
            return 'Still moving. It will show in this wallet on Arbitrum when it arrives.';
          }
          if (!window.confirm(`Relay has no free route for this amount right now. Withdraw through Hyperliquid instead? Its ${WITHDRAW_FEE_USDC} USDC fee is taken from the amount.`)) return 'Nothing was sent.';
        }
        const client = new ExchangeClient({ transport: new HttpTransport({ isTestnet: o.mode === 'testnet' }), wallet: eip1193Signer(o.provider, o.account) });
        await client.withdraw3({ destination: o.account as `0x${string}`, amount });
        return `Withdrawal accepted. The USDC reaches this wallet in about 3–5 minutes.`;
      };
      run()
        .then((msg) => {
          status.textContent = msg;
          input.value = '';
          o.onDone?.();
        })
        .catch((e: unknown) => {
          const m = e instanceof Error ? e.message : String(e ?? '');
          status.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled in your wallet. Nothing was sent.' : `Not sent: ${m.slice(0, 200)}`;
        })
        .finally(() => {
          busy = false;
          check();
        });
    });
  }
  draw();
  openInsight({ label: 'Funds', el: box });
}
