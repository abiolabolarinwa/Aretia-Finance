/**
 * Perps phase 3 and 4: placing orders on Hyperliquid. Loaded only when a ticket opens.
 *
 * - The person's own wallet (MetaMask, Rabby, WalletConnect: any EIP-1193 wallet) signs two things, once: Aretia's builder fee (the most
 *   Aretia may charge, never more) and an "agent" key that this device keeps. The agent can trade but never withdraw (Hyperliquid's rule).
 * - Every order after that is signed by the agent on this device, so there is no wallet pop-up for each trade.
 * - Orders are built by src/swings/perps/trade.ts and signed through @nktkas/hyperliquid; nothing else builds what is signed.
 * - Where it goes: tradingMode() in walletPerpsFlag.ts (test network, mainnet, or off).
 */
import { ExchangeClient, HttpTransport, InfoClient } from '@nktkas/hyperliquid';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { formatPrice } from '../swings/market/types.js';
import { buildOrders, builderFeeTenths, checkTicket, fees, liquidationPrice, roundSize } from '../swings/perps/trade.js';
import type { PerpMarket } from '../swings/perps/hyperliquid.js';
import { builderConfig, mainnetCapUsd, type tradingMode } from './walletPerpsFlag';
import { closeInsight, openInsight } from './walletInsights';

type Mode = Exclude<ReturnType<typeof tradingMode>, 'off'>;

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

/** The person's wallet, as the signing library wants one: it signs EIP-712 typed data with eth_signTypedData_v4. */
export function eip1193Signer(provider: Eip1193, account: string) {
  const primaryOf = (types: Record<string, readonly { name: string; type: string }[]>): string => {
    const used = new Set(Object.values(types).flatMap((fields) => fields.map((f) => f.type.replace(/\[\]$/, ''))));
    return Object.keys(types).find((t) => !used.has(t)) ?? Object.keys(types)[0]!;
  };
  return {
    getAddress: async (): Promise<string> => account,
    provider: { getNetwork: async (): Promise<{ chainId: number }> => ({ chainId: Number(await provider.request({ method: 'eth_chainId' })) }) },
    signTypedData: async (dom: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` }, types: { [key: string]: readonly { name: string; type: string }[] }, value: Record<string, unknown>): Promise<string> => {
      const domain: Record<string, unknown> = { ...dom };
      const domainFields = [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ].filter((f) => domain[f.name] !== undefined);
      const payload = JSON.stringify({ domain, types: { EIP712Domain: domainFields, ...types }, primaryType: primaryOf(types), message: value }, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
      return String(await provider.request({ method: 'eth_signTypedData_v4', params: [account, payload] }));
    },
  };
}

const agentKeyName = (mode: Mode, account: string): string => `aretia-perps-agent:${mode}:${account.toLowerCase()}`;

/** The agent key this device keeps for an account, if trading has been enabled here. */
function storedAgent(mode: Mode, account: string): `0x${string}` | null {
  try {
    const v = localStorage.getItem(agentKeyName(mode, account));
    return v && /^0x[0-9a-f]{64}$/i.test(v) ? (v as `0x${string}`) : null;
  } catch {
    return null;
  }
}

export interface TradeSession {
  mode: Mode;
  account: string;
  ready: boolean;
  enable(): Promise<void>;
  forget(): void;
  place(market: PerpMarket, o: { isBuy: boolean; kind: 'market' | 'limit'; size: number; price: number; leverage?: number; cross?: boolean; takeProfit?: number | null; stopLoss?: number | null; reduceOnly?: boolean }): Promise<string>;
  cancel(asset: number, oid: number): Promise<void>;
}

/** Hyperliquid's answer to an order, in plain words. Pure. */
export function describeStatuses(statuses: unknown): string {
  const list = Array.isArray(statuses) ? statuses : [];
  const first = list[0] as { filled?: { totalSz?: string; avgPx?: string }; resting?: { oid?: number }; error?: string } | string | undefined;
  if (!first) return 'Sent.';
  if (typeof first === 'string') return first === 'success' ? 'Sent.' : first;
  if (first.error) throw new Error(first.error);
  if (first.filled) return `Filled ${first.filled.totalSz ?? ''} at ${first.filled.avgPx ? formatPrice(Number(first.filled.avgPx)) : 'market'}.`;
  if (first.resting) return 'Order placed. It waits in the book until the price is reached.';
  return 'Sent.';
}

export function tradeSession(o: { mode: Mode; account: string; provider: Eip1193 }): TradeSession {
  const transport = new HttpTransport({ isTestnet: o.mode === 'testnet' });
  const info = new InfoClient({ transport });
  const main = () => new ExchangeClient({ transport, wallet: eip1193Signer(o.provider, o.account) });
  const builder = builderConfig();
  const agentExchange = () => {
    const key = storedAgent(o.mode, o.account);
    if (!key) throw new Error('Trading is not enabled on this device yet.');
    return new ExchangeClient({ transport, wallet: privateKeyToAccount(key) });
  };
  const s: TradeSession = {
    mode: o.mode,
    account: o.account,
    ready: storedAgent(o.mode, o.account) !== null,
    async enable() {
      // 1. The builder fee, signed by the person's own wallet, only if Aretia charges one here and it is not already approved.
      if (builder) {
        const approved = await info.maxBuilderFee({ user: o.account as `0x${string}`, builder: builder.address });
        if (Number(approved) < builderFeeTenths(builder.feePct)) await main().approveBuilderFee({ builder: builder.address, maxFeeRate: `${builder.feePct}%` });
      }
      // 2. A new agent key for this device, approved by the person's wallet under Aretia's name (a new approval replaces an old one).
      const key = generatePrivateKey();
      const agent = privateKeyToAccount(key);
      await main().approveAgent({ agentAddress: agent.address, agentName: 'Aretia' });
      localStorage.setItem(agentKeyName(o.mode, o.account), key);
      s.ready = true;
    },
    forget() {
      try {
        localStorage.removeItem(agentKeyName(o.mode, o.account));
      } catch {
        // nothing kept
      }
      s.ready = false;
    },
    async place(m, t) {
      const ex = agentExchange();
      // A closing order keeps the position's own leverage; only a new position sets it.
      if (t.leverage !== undefined) await ex.updateLeverage({ asset: m.asset, isCross: t.cross ?? true, leverage: Math.round(t.leverage) });
      const { orders, grouping } = buildOrders({ asset: m.asset, szDecimals: m.szDecimals, isBuy: t.isBuy, size: t.size, kind: t.kind, price: t.price, reduceOnly: t.reduceOnly ?? false, takeProfit: t.takeProfit ?? null, stopLoss: t.stopLoss ?? null });
      const res = await ex.order({ orders, grouping, ...(builder && o.mode === 'mainnet' ? { builder: { b: builder.address, f: builderFeeTenths(builder.feePct) } } : {}) });
      return describeStatuses((res as { response?: { data?: { statuses?: unknown } } }).response?.data?.statuses);
    },
    async cancel(asset, oid) {
      await agentExchange().cancel({ cancels: [{ a: asset, o: oid }] });
    },
  };
  return s;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The order ticket, in the bottom sheet: Long or Short, Market or Limit, the margin in dollars and the leverage, an optional take-profit and
 * stop-loss, and everything the order means shown before it is confirmed: size, value, liquidation price and both fees.
 */
export function openTicket(o: { market: PerpMarket; mid: () => number; long: boolean; mode: Mode; account: string; provider: Eip1193; available: number | null; onDone: () => void }): void {
  const m = o.market;
  const session = tradeSession({ mode: o.mode, account: o.account, provider: o.provider });
  const builder = builderConfig();
  const builderPct = builder && o.mode === 'mainnet' ? builder.feePct : 0;
  const cap = o.mode === 'mainnet' ? mainnetCapUsd() : null;
  let long = o.long;
  let kind: 'market' | 'limit' = 'market';
  let cross = !m.onlyIsolated;
  let leverage = Math.min(3, m.maxLeverage);

  const box = el('div', 'wpp-tk');
  if (o.mode === 'testnet') box.append(el('p', 'wpp-tk__net', 'Test network: play money, no real funds.'));
  const seg = (labels: [string, boolean, () => void][], cls: string): HTMLElement => {
    const s = el('div', `wpp-tk__seg ${cls}`);
    for (const [label, on, go] of labels) {
      const b = el('button', '', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => {
        s.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        go();
        update();
      });
      s.append(b);
    }
    return s;
  };
  box.append(
    seg(
      [
        ['Long', long, () => (long = true)],
        ['Short', !long, () => (long = false)],
      ],
      'is-side',
    ),
    seg(
      [
        ['Market', true, () => ((kind = 'market'), (priceWrap.hidden = true))],
        ['Limit', false, () => ((kind = 'limit'), (priceWrap.hidden = false))],
      ],
      '',
    ),
  );
  const field = (label: string, placeholder: string): [HTMLElement, HTMLInputElement] => {
    const w = el('label', 'wpp-tk__field');
    const i = el('input', 'wapp__input');
    i.inputMode = 'decimal';
    i.placeholder = placeholder;
    i.autocomplete = 'off';
    w.append(el('span', '', label), i);
    i.addEventListener('input', () => update());
    return [w, i];
  };
  const [marginWrap, marginIn] = field('Margin (USDC)', '0.00');
  const [priceWrap, priceIn] = field('Limit price', formatPrice(o.mid()).replace('$', ''));
  priceWrap.hidden = true;
  box.append(marginWrap, priceWrap);

  const levRow = el('div', 'wpp-tk__lev');
  const levLabel = el('strong', '', `${leverage}x`);
  const lev = el('input');
  lev.type = 'range';
  lev.min = '1';
  lev.max = String(m.maxLeverage);
  lev.step = '1';
  lev.value = String(leverage);
  lev.setAttribute('aria-label', 'Leverage');
  lev.addEventListener('input', () => {
    leverage = Number(lev.value);
    levLabel.textContent = `${leverage}x`;
    update();
  });
  levRow.append(el('span', '', 'Leverage'), levLabel, lev);
  box.append(levRow);
  if (!m.onlyIsolated)
    box.append(
      seg(
        [
          ['Cross margin', true, () => (cross = true)],
          ['Isolated', false, () => (cross = false)],
        ],
        'is-small',
      ),
    );
  const exits = el('details', 'wpp-tk__exits');
  exits.append(el('summary', '', 'Take profit and stop loss'));
  const [tpWrap, tpIn] = field('Take profit at', 'optional');
  const [slWrap, slIn] = field('Stop loss at', 'optional');
  exits.append(tpWrap, slWrap);
  box.append(exits);

  const sum = el('dl', 'wpp-tk__sum');
  const problem = el('p', 'wpp-tk__problem');
  const go = el('button', 'wpp-tk__go');
  go.type = 'button';
  const status = el('p', 'wpp-tk__status');
  status.setAttribute('role', 'status');
  box.append(sum, problem, go, status);

  const num = (i: HTMLInputElement): number | null => {
    const n = Number(i.value.replace(/[^0-9.]/g, ''));
    return i.value.trim() && Number.isFinite(n) && n > 0 ? n : null;
  };
  let busy = false;
  function update(): void {
    const margin = num(marginIn) ?? 0;
    const px = kind === 'limit' ? num(priceIn) ?? o.mid() : o.mid();
    const notional = margin * leverage;
    const size = px > 0 ? notional / px : 0;
    const liq = liquidationPrice({ entry: px, size, leverage, maxLeverage: m.maxLeverage, long });
    const f = fees(notional, builderPct, kind === 'limit');
    sum.replaceChildren();
    const row = (k: string, v: string): void => {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      sum.append(d);
    };
    row('Size', size > 0 ? `${roundSize(size, m.szDecimals)} ${m.coin}` : '–');
    row('Position value', notional > 0 ? usd(notional) : '–');
    row(cross ? 'Liquidation (estimate, isolated)' : 'Liquidation price', liq ? formatPrice(liq) : '–');
    row('Hyperliquid fee', notional > 0 ? usd(f.hyperliquid) : '–');
    if (builderPct > 0) row(`Aretia fee (${builderPct}%)`, notional > 0 ? usd(f.aretia) : '–');
    const check = checkTicket({ notional, margin, available: o.available, leverage, maxLeverage: m.maxLeverage, size, szDecimals: m.szDecimals, capUsd: cap });
    problem.textContent = margin > 0 ? check.problem ?? '' : '';
    go.className = `wpp-tk__go ${long ? 'is-long' : 'is-short'}`;
    go.textContent = !session.ready ? 'Enable trading' : `${long ? 'Long' : 'Short'} ${m.coin} ${leverage}x`;
    go.disabled = busy || (session.ready && !check.ok);
  }

  go.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    status.textContent = '';
    update();
    const run = async (): Promise<void> => {
      if (!session.ready) {
        status.textContent = 'Your wallet asks you to sign twice: Aretia’s fee, then this device’s trading key. Neither moves any funds.';
        await session.enable();
        status.textContent = 'Trading is enabled on this device.';
        return;
      }
      const margin = num(marginIn) ?? 0;
      const px = kind === 'limit' ? num(priceIn) ?? 0 : o.mid();
      const notional = margin * leverage;
      // A last look: leverage above 10x is confirmed separately, because a small move can liquidate it.
      if (leverage > 10 && !window.confirm(`${leverage}x leverage: a ${(100 / leverage).toFixed(1)}% move against you can wipe out this margin. Place the order?`)) return;
      status.textContent = 'Sending…';
      const msg = await session.place(m, { isBuy: long, kind, size: notional / px, price: px, leverage, cross, takeProfit: num(tpIn), stopLoss: num(slIn) });
      status.textContent = msg;
      o.onDone();
    };
    run()
      .catch((e: unknown) => {
        status.textContent = e instanceof Error ? `Not sent: ${e.message.slice(0, 200)}` : 'Not sent.';
      })
      .finally(() => {
        busy = false;
        update();
      });
  });
  update();
  openInsight({ label: `${long ? 'Long' : 'Short'} ${m.coin}`, el: box });
}

/** Closes a whole position at the market price, after the person confirms. Resolves to Hyperliquid's answer in words. */
export async function closePosition(o: { market: PerpMarket; size: number; mid: number; mode: Mode; account: string; provider: Eip1193 }): Promise<string | null> {
  const s = tradeSession({ mode: o.mode, account: o.account, provider: o.provider });
  if (!s.ready) throw new Error('Enable trading on this device first (open Long or Short once).');
  const side = o.size > 0 ? 'long' : 'short';
  if (!window.confirm(`Close your ${o.market.coin} ${side} of ${Math.abs(o.size)} at the market price?`)) return null;
  return s.place(o.market, { isBuy: o.size < 0, kind: 'market', size: Math.abs(o.size), price: o.mid, reduceOnly: true });
}

/** Cancels one open order. */
export async function cancelOrder(o: { asset: number; oid: number; mode: Mode; account: string; provider: Eip1193 }): Promise<void> {
  const s = tradeSession({ mode: o.mode, account: o.account, provider: o.provider });
  if (!s.ready) throw new Error('Enable trading on this device first (open Long or Short once).');
  await s.cancel(o.asset, o.oid);
}

export { closeInsight };
