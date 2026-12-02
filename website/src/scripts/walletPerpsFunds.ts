/**
 * Add funds and Withdraw for perps, inside the app (bridge rules: src/swings/perps/bridge.ts).
 *
 * Deposit: the person's wallet sends USDC on Arbitrum to Hyperliquid's bridge (one transaction they approve; it needs a little ETH on
 * Arbitrum for gas). Hyperliquid credits the account that sent it in under a minute. Never less than 5 USDC, which would be lost.
 * Withdraw: the person's wallet signs a Hyperliquid withdrawal to its own address; USDC arrives on Arbitrum in a few minutes, less $1.
 * Aretia never holds the money: the wallet signs both, and the account on Hyperliquid is the wallet's own.
 */
import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid';
import { BRIDGE, depositProblem, fromUnits, MIN_DEPOSIT_USDC, toUnits, transferData, walletUsdc, WITHDRAW_FEE_USDC, withdrawProblem } from '../swings/perps/bridge.js';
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
async function onNetwork(provider: Eip1193, net: (typeof BRIDGE)['mainnet']): Promise<void> {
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
  const net = BRIDGE[o.mode];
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
  void walletUsdc(net, o.account).then((u) => {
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
    const notes = el('ul', 'wpp-funds__notes');
    const problem = el('p', 'wpp-tk__problem');
    const go = el('button', 'wpp-tk__go');
    go.type = 'button';
    const status = el('p', 'wpp-tk__status');
    status.setAttribute('role', 'status');
    const note = (t: string): void => void notes.append(el('li', '', t));

    if (tab === 'deposit') {
      have.textContent = walletUnits === null ? `Reading your USDC on ${net.name}…` : `${usd(Number(fromUnits(walletUnits)))} USDC in this wallet on ${net.name}`;
      max.addEventListener('click', () => {
        if (walletUnits !== null) input.value = fromUnits(walletUnits);
        check();
      });
      note(`Sent from this wallet on ${net.name} to Hyperliquid's bridge, and credited to your Hyperliquid account in under a minute.`);
      note(`At least ${MIN_DEPOSIT_USDC} USDC: Hyperliquid does not credit less, and it would be lost.`);
      note(`Your wallet pays a small network fee in ETH on ${net.name}.`);
    } else {
      have.textContent = o.available === null ? 'Reading your Hyperliquid account…' : `${usd(o.available)} you can withdraw`;
      max.addEventListener('click', () => {
        if (o.available !== null) input.value = String(Math.floor(o.available * 100) / 100);
        check();
      });
      note(`Sent by Hyperliquid to this wallet's address on ${net.name} in about 3–5 minutes.`);
      note(`Hyperliquid's $${WITHDRAW_FEE_USDC} withdrawal fee comes out of the amount.`);
      note('Your wallet signs the withdrawal; no network fee.');
    }
    const head = el('div', 'wpp-funds__head');
    head.append(have, max);
    body.append(amountWrap, head, notes, problem, go, status);

    function check(): void {
      const units = toUnits(input.value);
      const why = tab === 'deposit' ? depositProblem(units, walletUnits) : withdrawProblem(units, o.available);
      problem.textContent = input.value.trim() ? why ?? '' : '';
      const amt = units === null ? '' : ` ${fromUnits(units)} USDC`;
      go.textContent = busy ? (tab === 'deposit' ? 'Waiting for your wallet…' : 'Waiting for your signature…') : tab === 'deposit' ? `Add${amt} to Hyperliquid` : `Withdraw${amt}`;
      go.disabled = busy || why !== null;
      go.className = 'wpp-tk__go is-funds-go';
    }
    input.addEventListener('input', check);
    check();

    go.addEventListener('click', () => {
      const units = toUnits(input.value);
      if (busy || units === null) return;
      const amount = fromUnits(units);
      const sure =
        tab === 'deposit'
          ? window.confirm(`Send ${amount} USDC from this wallet on ${net.name} to your Hyperliquid account?`)
          : window.confirm(`Withdraw ${amount} USDC from Hyperliquid to this wallet on ${net.name}? You receive about ${fromUnits(units - BigInt(WITHDRAW_FEE_USDC) * 1_000_000n)} USDC after the $${WITHDRAW_FEE_USDC} fee.`);
      if (!sure) return;
      busy = true;
      status.textContent = '';
      check();
      const run = async (): Promise<string> => {
        if (tab === 'deposit') {
          await onNetwork(o.provider, net);
          const hash = String(await o.provider.request({ method: 'eth_sendTransaction', params: [{ from: o.account, to: net.usdc, data: transferData(net.bridge, units), value: '0x0' }] }));
          return `Sent. Hyperliquid credits it to your account in under a minute. ${net.explorer}${hash}`;
        }
        const client = new ExchangeClient({ transport: new HttpTransport({ isTestnet: o.mode === 'testnet' }), wallet: eip1193Signer(o.provider, o.account) });
        await client.withdraw3({ destination: o.account as `0x${string}`, amount });
        return `Withdrawal accepted. The USDC reaches this wallet on ${net.name} in about 3–5 minutes.`;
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
  openInsight({ label: 'Hyperliquid funds', el: box });
}
