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
              `No USDC on ${net.name.replace(/ One$/, '')} in this wallet. Send USDC to this address on ${net.name.replace(/ One$/, '')} to add funds.`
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
