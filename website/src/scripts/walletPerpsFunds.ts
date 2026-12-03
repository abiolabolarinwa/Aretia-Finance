/**
 * Add funds and Withdraw for perps, inside the app (bridge rules: src/swings/perps/bridge.ts).
 *
 * Deposit: the person's wallet sends USDC on Arbitrum to Hyperliquid's bridge (one transaction they approve; it needs a little ETH on
 * Arbitrum for gas). Hyperliquid credits the account that sent it in under a minute. Never less than 5 USDC, which would be lost.
 * Withdraw: the person's wallet signs a Hyperliquid withdrawal to its own address; USDC arrives on Arbitrum in a few minutes, less $1.
 * Aretia never holds the money: the wallet signs both, and the account on Hyperliquid is the wallet's own.
 */
import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid';
import { fromUnits, toUnits, walletUsdc, WITHDRAW_FEE_USDC, withdrawProblem, type BridgeNet } from '../swings/perps/bridge.js';
import { allowanceData, approveData, CCTP, cctpDepositProblem, depositForBurnData, maxFeeFor } from '../swings/perps/cctp.js';
import { checkSwap, formatAmount, GET_USDC_SOURCES, maxSellable, parseAmount, quoteBody, registryNames, settlerCheckCalls, swapProblem, type CheckedSwap, type SwapSource } from '../swings/perps/getUsdc.js';
import { EVM_NATIVE_ADDRESS } from '../swings/core/types.js';
import { eip1193Signer } from './walletPerpsTrade';
import { openInsight } from './walletInsights';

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
async function onNetwork(provider: Eip1193, net: { chainHex: string; name: string; rpc: string; explorer: string }): Promise<void> {
  const now = String(await provider.request({ method: 'eth_chainId' })).toLowerCase();
  if (now === net.chainHex) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: net.chainHex }] });
  } catch (e) {
    if ((e as { code?: number } | null)?.code !== 4902) throw e;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: net.chainHex, chainName: net.name, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [net.rpc], blockExplorerUrls: [net.explorer.replace(/tx\/$/, '')] }],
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

  function draw(): void {
    tabs.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (tab === 'deposit'))));
    body.replaceChildren();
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
            ? // Only when there is nothing to add is the network named, so someone holding USDC elsewhere knows why it reads zero.
              'No USDC in this wallet yet. Swap some below, or send USDC to this address.'
            : `${usd(Number(fromUnits(walletUnits)))} USDC in this wallet`;
      max.addEventListener('click', () => {
        if (walletUnits !== null) input.value = fromUnits(walletUnits);
        input.dispatchEvent(new Event('input'));
      });

    } else {
      have.textContent = o.available === null ? 'Reading your perps account…' : `${usd(o.available)} you can withdraw`;
      max.addEventListener('click', () => {
        if (o.available !== null) input.value = String(Math.floor(o.available * 100) / 100);
        input.dispatchEvent(new Event('input'));
      });

    }
    const head = el('div', 'wpp-funds__head');
    head.append(have, max);
    body.append(amountWrap, head, problem, go, status);
    // Holding ETH or USDT instead of USDC: swap it here, without leaving the sheet.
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
    }

    function check(): void {
      const units = toUnits(input.value);
      const why = tab === 'deposit' ? cctpDepositProblem(units, walletUnits) : withdrawProblem(units, o.available);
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

    go.addEventListener('click', () => {
      const units = toUnits(input.value);
      if (busy || units === null) return;
      const amount = fromUnits(units);
      const sure =
        tab === 'deposit'
          ? window.confirm(`Add ${amount} USDC from this wallet to your perps account? A transfer fee of about $0.20 is taken from the amount, and your wallet pays a small network fee in ETH.`)
          : window.confirm(`Withdraw ${amount} USDC from your perps account to this wallet? You receive about ${fromUnits(units - BigInt(WITHDRAW_FEE_USDC) * 1_000_000n)} USDC after the $${WITHDRAW_FEE_USDC} fee.`);
      if (!sure) return;
      busy = true;
      status.textContent = '';
      check();
      const run = async (): Promise<string> => {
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
