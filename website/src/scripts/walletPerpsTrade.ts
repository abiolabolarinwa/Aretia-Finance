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
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { buildOrders, builderFeeTenths, checkTicket, fees, liquidationPrice, moveToLiquidationPct, outcomeAt, roundSize, scenarioMoves, TAKER_FEE } from '../swings/perps/trade.js';
import type { PerpMarket } from '../swings/perps/hyperliquid.js';
import { builderConfig, mainnetCapUsd, type tradingMode } from './walletPerpsFlag';
import { closeInsight, openInsight, setInsightTitle } from './walletInsights';
import { coinPic } from './walletPerpsPic';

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
export function openTicket(o: { market: PerpMarket; mid: () => number; long: boolean; mode: Mode; account: string; provider: Eip1193; available: number | null; onDone: () => void; quantity?: number | null }): void {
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
        ['↗ Long', long, () => ((long = true), setInsightTitle(`Long ${m.coin}`), paintLimitChips(), paintExitChips())],
        ['↘ Short', !long, () => ((long = false), setInsightTitle(`Short ${m.coin}`), paintLimitChips(), paintExitChips())],
      ],
      'is-side',
    ),
  );
  const kindSeg = seg(
    [
      ['Market', true, () => setKind('market')],
      ['Limit', false, () => setKind('limit')],
    ],
    'is-small',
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
  const [priceWrap, priceIn] = field('Price', '');
  const priceLabel = priceWrap.querySelector('span')!;
  // Market or Limit is chosen from the price box too: in Market it reads "Market", and tapping it turns the order into a limit order at the mid.
  const plain = (n: number): string => formatPrice(n).replace(/[$,]/g, '');
  const limitChips = el('div', 'wpp-tk__chips wpp-tk__pxchips');
  const setKind = (k: 'market' | 'limit'): void => {
    kind = k;
    kindSeg.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === (k === 'limit'))));
    priceIn.readOnly = k === 'market';
    priceWrap.classList.toggle('is-market', k === 'market');
    priceLabel.textContent = k === 'market' ? `Price · ≈ ${formatPrice(o.mid())}` : 'Limit price';
    if (k === 'market') priceIn.value = 'Market';
    else if (!num(priceIn)) priceIn.value = plain(o.mid());
    limitChips.hidden = k === 'market';
    paintLimitChips();
    update();
  };
  priceIn.addEventListener('click', () => {
    if (kind === 'market') {
      setKind('limit');
      priceIn.select();
    }
  });
  // Quick limit prices: the mid, or a little better than it (below for a long, above for a short).
  function paintLimitChips(): void {
    limitChips.replaceChildren();
    for (const [label, off] of [['Mid', 0], [long ? '−0.5%' : '+0.5%', 0.5], [long ? '−1%' : '+1%', 1], [long ? '−2%' : '+2%', 2]] as const) {
      const b = el('button', 'wpp-tk__chip', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        priceIn.value = plain(o.mid() * (1 + ((long ? -1 : 1) * off) / 100));
        update();
      });
      limitChips.append(b);
    }
  }
  // Quick amounts: a share of the margin available on Hyperliquid.
  const quick = el('div', 'wpp-tk__chips');
  if (o.available !== null && o.available > 0) {
    const avail = o.available;
    for (const [label, share] of [['25%', 0.25], ['50%', 0.5], ['75%', 0.75], ['Max', 1]] as const) {
      const b = el('button', 'wpp-tk__chip', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        marginIn.value = (Math.floor(avail * share * 100) / 100).toFixed(2);
        update();
      });
      quick.append(b);
    }
    marginWrap.append(el('small', 'wpp-tk__avail', `Available ${usd(avail)}`));
  }
  // A quantity typed beside Long and Short (in the coin) fills the margin it needs at the current price and leverage.
  if (o.quantity && o.quantity > 0 && o.mid() > 0) marginIn.value = ((o.quantity * o.mid()) / leverage).toFixed(2);
  const pair = el('div', 'wpp-tk__pair');
  pair.append(marginWrap, priceWrap);
  box.append(pair, ...(quick.childElementCount ? [quick] : []), limitChips);

  const levRow = el('div', 'wpp-tk__lev');
  const levLabel = el('strong', '', `${leverage}x`);
  const levRisk = el('span', 'wpp-tk__risk');
  const lev = el('input');
  lev.type = 'range';
  lev.min = '1';
  lev.max = String(m.maxLeverage);
  lev.step = '1';
  lev.value = String(leverage);
  lev.setAttribute('aria-label', 'Leverage');
  const setLev = (v: number): void => {
    leverage = Math.max(1, Math.min(m.maxLeverage, Math.round(v)));
    lev.value = String(leverage);
    levLabel.textContent = `${leverage}x`;
    update();
  };
  lev.addEventListener('input', () => setLev(Number(lev.value)));
  const levChips = el('div', 'wpp-tk__chips');
  for (const v of [...new Set([2, 5, 10, 20, m.maxLeverage])].filter((v) => v <= m.maxLeverage)) {
    const b = el('button', 'wpp-tk__chip', `${v}x`);
    b.type = 'button';
    b.dataset.lev = String(v);
    b.addEventListener('click', () => setLev(v));
    levChips.append(b);
  }
  const levHead = el('div', 'wpp-tk__levhead');
  levHead.append(el('span', '', 'Leverage'), levRisk, levLabel);
  levRow.append(levHead, lev, levChips);
  box.append(levRow);
  const settings = el('div', 'wpp-tk__settings');
  settings.append(kindSeg);
  if (!m.onlyIsolated)
    settings.append(
      seg(
        [
          ['Cross', true, () => (cross = true)],
          ['Isolated', false, () => (cross = false)],
        ],
        'is-small',
      ),
    );
  box.insertBefore(settings, pair);
  const exits = el('details', 'wpp-tk__exits');
  exits.append(el('summary', '', 'Take profit and stop loss'));
  const [tpWrap, tpIn] = field('Take profit at', 'optional');
  const [slWrap, slIn] = field('Stop loss at', 'optional');
  const exitPair = el('div', 'wpp-tk__pair');
  exitPair.append(tpWrap, slWrap);
  const tpChips = el('div', 'wpp-tk__chips');
  const slChips = el('div', 'wpp-tk__chips');
  const exitChips = el('div', 'wpp-tk__pair');
  exitChips.append(tpChips, slChips);
  // One-tap exits by return on the margin: the price where the position makes +25% / +50% / +100%, or loses 10% / 25% / 50%.
  function paintExitChips(): void {
    const entry = (): number => (kind === 'limit' ? num(priceIn) ?? o.mid() : o.mid());
    const at = (roe: number): string => plain(entry() * (1 + ((long ? 1 : -1) * roe) / leverage / 100));
    const make = (box2: HTMLElement, input: HTMLInputElement, list: number[]): void => {
      box2.replaceChildren();
      for (const roe of list) {
        const b = el('button', `wpp-tk__chip ${roe > 0 ? 'is-up' : 'is-down'}`, `${roe > 0 ? '+' : '−'}${Math.abs(roe)}%`);
        b.type = 'button';
        b.title = roe > 0 ? `Take profit when the position is up ${roe}% on its margin` : `Stop out when the position is down ${-roe}% on its margin`;
        b.addEventListener('click', () => {
          input.value = at(roe);
          update();
        });
        box2.append(b);
      }
    };
    make(tpChips, tpIn, [25, 50, 100]);
    make(slChips, slIn, [-10, -25, -50]);
  }
  exits.append(exitPair, exitChips);

  // The outlook: where the position would be liquidated, what a move in the price would make or lose, and the most that can be lost.
  const out = el('section', 'wpp-tk__out');
  out.setAttribute('aria-label', 'What this position could make or lose');
  const outHead = el('div', 'wpp-tk__outhead');
  const runway = el('div', 'wpp-tk__runway');
  runway.setAttribute('aria-hidden', 'true');
  const whatIf = el('div', 'wpp-tk__whatif');
  const wiLabel = el('span', 'wpp-tk__wilabel');
  const wiResult = el('strong', 'wpp-tk__wiresult');
  const wiRange = el('input');
  wiRange.type = 'range';
  wiRange.step = '0.1';
  wiRange.setAttribute('aria-label', 'Try a price move');
  let movePct = 0;
  let moveTouched = false;
  wiRange.addEventListener('input', () => {
    movePct = Number(wiRange.value);
    moveTouched = true;
    update();
  });
  whatIf.append(wiLabel, wiResult, wiRange);
  const scen = el('div', 'wpp-tk__scen');
  const worst = el('p', 'wpp-tk__worst');
  out.append(outHead, runway, whatIf, scen, worst);
  box.append(out, exits);

  const sum = el('dl', 'wpp-tk__sum');
  const problem = el('p', 'wpp-tk__problem');
  const go = el('button', 'wpp-tk__go');
  go.type = 'button';
  const status = el('p', 'wpp-tk__status');
  status.setAttribute('role', 'status');
  const goLine = el('span', 'wpp-tk__goline');
  const foot = el('div', 'wpp-tk__foot');
  foot.append(problem, go, status);
  box.append(sum, foot);

  const num = (i: HTMLInputElement): number | null => {
    const n = Number(i.value.replace(/[^0-9.]/g, ''));
    return i.value.trim() && Number.isFinite(n) && n > 0 ? n : null;
  };
  let busy = false;
  let afterUpdate: ((p: { margin: number; px: number; size: number; liq: number | null; fee: number; notional: number }) => void) | null = null;
  const signed = (n: number): string => `${n >= 0 ? '+' : '−'}${usd(Math.abs(n))}`;
  const pct = (n: number, d = 1): string => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}%`;
  const tone = (n: number, liquidated = false): string => (liquidated ? 'is-liq' : n >= 0 ? 'is-up' : 'is-down');

  /** The outlook card: the liquidation headline, the price runway, the "what if" slider, round-number scenarios and the worst case. */
  function paintOutlook(p: { margin: number; px: number; size: number; liq: number | null; openFee: number; feeRate: number }): void {
    const ready = p.margin > 0 && p.px > 0 && p.size > 0;
    out.classList.toggle('is-empty', !ready);
    if (!ready) {
      outHead.replaceChildren(el('strong', '', 'See your profit, loss and liquidation'), el('span', '', 'Enter an amount to see what this position could make or lose.'));
      runway.replaceChildren();
      whatIf.hidden = true;
      scen.replaceChildren();
      worst.textContent = '';
      return;
    }
    whatIf.hidden = false;
    const at = (price: number) => outcomeAt({ entry: p.px, size: p.size, margin: p.margin, long, liq: p.liq, openFee: p.openFee, feeRate: p.feeRate }, price);
    const dist = moveToLiquidationPct(p.px, p.liq);
    const moves = scenarioMoves(dist);
    const span = Math.max(...moves.map(Math.abs));

    // Headline: how far the price may go against the position.
    const danger = dist === null ? '' : dist < 3 ? 'is-extreme' : dist < 8 ? 'is-high' : dist < 20 ? 'is-mid' : 'is-low';
    outHead.className = `wpp-tk__outhead ${danger}`;
    outHead.replaceChildren(
      el('span', '', cross ? 'Liquidation (estimate)' : 'Liquidation price'),
      el('strong', '', p.liq ? formatPrice(p.liq) : 'None in range'),
      el('span', '', dist === null ? 'The price would have to go to zero.' : `A ${dist.toFixed(dist < 1 ? 2 : 1)}% move ${long ? 'down' : 'up'} closes the position and takes the margin.`),
    );

    // The "what if" slider, from a move that liquidates to the same move the other way.
    wiRange.min = String(-span);
    wiRange.max = String(span);
    if (!moveTouched) movePct = moves[4] ?? span / 2;
    movePct = Math.max(-span, Math.min(span, movePct));
    wiRange.value = String(movePct);
    const wiPrice = p.px * (1 + movePct / 100);
    const wi = at(wiPrice);
    wiLabel.textContent = `If ${m.coin} goes ${movePct >= 0 ? 'up' : 'down'} ${Math.abs(movePct).toFixed(1)}% to ${formatPrice(wiPrice)}`;
    wiResult.className = `wpp-tk__wiresult ${tone(wi.pnl, wi.liquidated)}`;
    wiResult.textContent = wi.liquidated ? `Liquidated · −${usd(p.margin)}` : `${signed(wi.pnl)} · ${pct(wi.roePct, 0)}`;

    // The runway: liquidation, stop loss, entry, take profit and the tried price on one line.
    const tp = num(tpIn);
    const sl = num(slIn);
    const marks: [string, number, string][] = [
      ['Now', p.px, 'is-entry'],
      ...(p.liq ? [['Liq.', p.liq, 'is-liq'] as [string, number, string]] : []),
      ...(sl ? [['SL', sl, 'is-sl'] as [string, number, string]] : []),
      ...(tp ? [['TP', tp, 'is-tp'] as [string, number, string]] : []),
    ];
    const prices = [...marks.map((x) => x[1]), wiPrice, p.px * (1 + span / 100), p.px * (1 - span / 100)];
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    const posOf = (price: number): number => (hi > lo ? ((price - lo) / (hi - lo)) * 92 + 4 : 50);
    const track = el('div', `wpp-tk__track ${long ? 'is-long' : 'is-short'}`);
    track.style.setProperty('--entry', `${posOf(p.px)}%`);
    runway.replaceChildren(track);
    marks.forEach(([label, price, cls], i) => {
      const mk = el('span', `wpp-tk__mark ${cls} ${i % 2 ? 'is-below' : ''}`);
      mk.style.left = `${posOf(price)}%`;
      mk.append(el('b', '', label), el('i', '', formatPrice(price)));
      runway.append(mk);
    });
    const dot = el('span', `wpp-tk__dot ${tone(wi.pnl, wi.liquidated)}`);
    dot.style.left = `${posOf(wiPrice)}%`;
    runway.append(dot);

    // Round-number scenarios; tapping one moves the slider there.
    scen.replaceChildren();
    for (const mv of moves) {
      const r = at(p.px * (1 + mv / 100));
      const b = el('button', `wpp-tk__sc ${tone(r.pnl, r.liquidated)}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(Math.abs(mv - movePct) < 1e-9));
      b.append(el('span', '', `${mv > 0 ? '+' : '−'}${Math.abs(mv)}%`), el('strong', '', r.liquidated ? 'Liquidated' : signed(r.pnl)));
      b.addEventListener('click', () => {
        movePct = mv;
        moveTouched = true;
        update();
      });
      scen.append(b);
    }

    // The worst case, and what the take-profit and stop-loss would bring.
    const lines = [cross ? `Cross margin can use the rest of your Hyperliquid balance before liquidation, so you could lose more than ${usd(p.margin)}.` : `The most you can lose is your margin: ${usd(p.margin)}.`];
    if (tp) {
      const r = at(tp);
      lines.push(`Take profit at ${formatPrice(tp)}: ${signed(r.pnl)} (${pct(r.roePct, 0)}).`);
    }
    if (sl) {
      const r = at(sl);
      lines.push(r.liquidated ? `Stop loss at ${formatPrice(sl)} is past liquidation: it would never fill.` : `Stop loss at ${formatPrice(sl)}: ${signed(r.pnl)} (${pct(r.roePct, 0)}).`);
    }
    worst.replaceChildren(...lines.map((t) => el('span', '', t)));
  }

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
    row('Entry price', px > 0 ? formatPrice(px) : '–');
    // One fee, as the person pays it (Hyperliquid's and Aretia's together).
    row('Fee', notional > 0 ? usd(f.total) : '–');
    paintOutlook({ margin, px, size, liq, openFee: f.total, feeRate: TAKER_FEE + builderPct / 100 });
    const rel = leverage / m.maxLeverage;
    const risk = leverage <= 3 ? ['Low risk', 'is-low'] : rel <= 0.35 && leverage <= 10 ? ['Medium risk', 'is-mid'] : rel <= 0.7 ? ['High risk', 'is-high'] : ['Extreme risk', 'is-extreme'];
    levRisk.textContent = risk[0]!;
    levRisk.className = `wpp-tk__risk ${risk[1]}`;
    levChips.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.lev) === leverage)));
    const check = checkTicket({ notional, margin, available: o.available, leverage, maxLeverage: m.maxLeverage, size, szDecimals: m.szDecimals, capUsd: cap });
    problem.textContent = margin > 0 ? check.problem ?? '' : '';
    go.className = `wpp-tk__go ${long ? 'is-long' : 'is-short'}`;
    go.replaceChildren(document.createTextNode(!session.ready ? 'Enable trading' : `${long ? 'Long' : 'Short'} ${m.coin} ${leverage}x`));
    goLine.textContent = session.ready && size > 0 ? `${roundSize(size, m.szDecimals)} ${m.coin} · ${usd(notional)} · ${kind === 'limit' ? `limit ${formatPrice(px)}` : 'market'}` : '';
    if (goLine.textContent) go.append(goLine);
    if (kind === 'market') priceLabel.textContent = `Price · ≈ ${formatPrice(o.mid())}`;
    go.disabled = busy || (session.ready && !check.ok);
    afterUpdate?.({ margin, px, size, liq, fee: f.total, notional });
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

  // ---- The layout: a compact head, the amount large in the middle, leverage, liquidation and exits on one line, quick amounts and
  // Aretia's own keypad (no phone keyboard over the sheet), the fee that opens the details, and one big button. The pieces built
  // above keep their logic; they are only placed here.
  const sideSeg = box.querySelector<HTMLElement>('.wpp-tk__seg.is-side')!;
  const crossSeg = settings.querySelectorAll<HTMLElement>('.wpp-tk__seg')[1] ?? null;
  const pressOther = (segEl: HTMLElement | null): void => {
    segEl?.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')?.click();
  };
  const pill = (label: () => string, next: () => void, title: string): HTMLButtonElement => {
    const b = el('button', 'wpp-tk__pill');
    b.type = 'button';
    b.title = title;
    const paint = (): void => {
      b.textContent = `${label()} ⇄`;
    };
    b.addEventListener('click', () => {
      next();
      paint();
    });
    paint();
    return b;
  };
  const head = el('div', 'wpp-tk__head');
  // The head also drags the sheet down to close it (walletInsights.ts).
  head.dataset.sheetDrag = '';
  const who = el('div', 'wpp-tk__who');
  const whoText = el('div', 'wpp-tk__whotext');
  const priceNow = el('span', 'wpp-tk__pricenow', `Price ${formatPrice(o.mid())}`);
  const nameLine = el('div', 'wpp-tk__name');
  nameLine.append(el('strong', '', m.coin), el('span', 'wpp-tk__maxlev', `up to ${m.maxLeverage}x`));
  whoText.append(nameLine, priceNow);
  who.append(coinPic(m.coin, 40), whoText);
  const pills = el('div', 'wpp-tk__pills');
  if (crossSeg) pills.append(pill(() => (cross ? 'Cross' : 'Isolated'), () => pressOther(crossSeg), 'Margin mode: tap to switch between cross and isolated'));
  pills.append(pill(() => (kind === 'market' ? 'Market' : 'Limit'), () => pressOther(kindSeg), 'Order type: tap to switch between market and limit'));
  head.append(who, pills);

  // The amount: the margin in dollars, large, coloured by the side; what it buys underneath, or what is wrong with it.
  const amount = el('div', 'wpp-tk__amount');
  marginIn.placeholder = '0';
  marginIn.setAttribute('aria-label', 'Margin in US dollars');
  const amountRow = el('label', 'wpp-tk__amountrow');
  amountRow.append(el('span', 'wpp-tk__cur', '$'), marginIn);
  const amountNote = el('p', 'wpp-tk__amountnote');
  amount.append(amountRow, amountNote, problem);

  // Which field the keypad writes into: the amount, or the limit price / take profit / stop loss once one is tapped.
  let target: HTMLInputElement = marginIn;
  const keyTargets = [marginIn, priceIn, tpIn, slIn];
  const markTarget = (i: HTMLInputElement): void => {
    target = i;
    amount.classList.toggle('is-target', i === marginIn);
    for (const x of keyTargets) if (x !== marginIn) x.closest('label')?.classList.toggle('is-target', x === i);
  };
  for (const i of keyTargets) {
    // The keypad below is the keyboard on a phone; a computer keyboard still types into the fields.
    i.inputMode = 'none';
    i.addEventListener('focus', () => {
      if (i === priceIn && kind === 'market') return;
      markTarget(i);
    });
  }
  // The keypad: digits in three columns and the amount shortcuts in a fourth (25% / 50% / 75% / Max of what is available, or +$10 /
  // +$50 / +$100 / Clear when that is not known), so no separate row of chips is needed.
  const pad = el('div', 'wpp-tk__pad');
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Keypad');
  const tick = (): void => {
    try {
      navigator.vibrate?.(6);
    } catch {
      // no vibration here
    }
  };
  const keyOf = (k: string): HTMLButtonElement => {
    const b = el('button', `wpp-tk__key${k === 'del' ? ' is-back' : ''}`, k === 'del' ? '' : k);
    b.type = 'button';
    if (k === 'del') {
      b.setAttribute('aria-label', 'Delete (hold to clear)');
      b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-5 6M12 9l5 6"/></svg>';
    }
    b.addEventListener('click', () => {
      tick();
      const v = target.value === 'Market' ? '' : target.value;
      let next: string;
      if (k === 'del') next = v.slice(0, -1);
      else if (k === '.') next = v.includes('.') ? v : `${v || '0'}.`;
      else next = v === '0' ? k : v + k;
      // Dollars keep two decimals at most; every field keeps to twelve digits.
      if (target === marginIn && /\.\d{3,}$/.test(next)) return;
      if (next.replace('.', '').length > 12) return;
      target.value = next;
      update();
    });
    return b;
  };
  const shortcut = (label: string, title: string, run: () => void): HTMLButtonElement => {
    const b = el('button', 'wpp-tk__key is-side', label);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', () => {
      tick();
      markTarget(marginIn);
      run();
      update();
    });
    return b;
  };
  const avail = o.available !== null && o.available > 0 ? o.available : null;
  const shortcuts = avail
    ? ([['25%', 0.25], ['50%', 0.5], ['75%', 0.75], ['Max', 1]] as const).map(([label, share]) =>
        shortcut(label, `${label === 'Max' ? 'All' : label} of the ${usd(avail)} available`, () => {
          marginIn.value = (Math.floor(avail * share * 100) / 100).toFixed(2);
        }),
      )
    : [
        ...[10, 50, 100].map((n) =>
          shortcut(`+$${n}`, `Add $${n} to the margin`, () => {
            const v = num(marginIn) ?? 0;
            marginIn.value = String(Math.round((v + n) * 100) / 100);
          }),
        ),
        shortcut('Clear', 'Clear the amount', () => {
          marginIn.value = '';
        }),
      ];
  const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', 'del']];
  rows.forEach((r, i) => pad.append(...r.map(keyOf), shortcuts[i]!));
  // Holding delete clears the field.
  const back = pad.querySelector<HTMLButtonElement>('.is-back')!;
  let holdTimer = 0;
  back.addEventListener('pointerdown', () => {
    holdTimer = window.setTimeout(() => {
      target.value = '';
      update();
    }, 500);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) back.addEventListener(ev, () => clearTimeout(holdTimer));

  // Leverage: a track that warms from green to red as the risk grows, with the value riding on the thumb.
  levRow.classList.add('is-slider');
  const levBubble = el('span', 'wpp-tk__levbubble');
  const levTrack = el('div', 'wpp-tk__levtrack');
  levTrack.append(lev, levBubble);
  const levEnds = el('div', 'wpp-tk__levends');
  levEnds.append(el('span', '', '1x'), el('span', '', `${m.maxLeverage}x`));
  levHead.replaceChildren(el('span', '', 'Leverage'), levRisk);
  levRow.replaceChildren(levHead, levTrack, levEnds);

  // Liquidation as a safety distance, and the exits, on one line.
  const info = el('div', 'wpp-tk__info');
  const liqBox = el('div', 'wpp-tk__liq');
  const liqVal = el('strong', '', '–');
  const liqGap = el('span', 'wpp-tk__gap');
  liqBox.title = 'Estimated liquidation price, and how far the price may move before it';
  liqBox.append(el('span', 'wpp-tk__k', 'Liq.'), liqVal, liqGap);
  const exitBtn = el('button', 'wpp-tk__exitbtn');
  exitBtn.type = 'button';
  const paintExitBtn = (): void => {
    const on = num(tpIn) !== null || num(slIn) !== null;
    exitBtn.textContent = exits.open ? 'Hide TP/SL' : on ? 'TP/SL ✓' : 'TP/SL +';
  };
  exitBtn.addEventListener('click', () => {
    exits.open = !exits.open;
    if (!exits.open && target !== marginIn && target !== priceIn) markTarget(marginIn);
    paintExitBtn();
  });
  exits.querySelector('summary')?.remove();
  info.append(liqBox, exitBtn);

  // The fee, which opens the details: the order summary and the profit and loss outlook.
  const more = el('details', 'wpp-tk__more');
  const feeLine = el('summary', 'wpp-tk__fee', 'Fee and details');
  more.append(feeLine, sum, out);

  // Not enough on Hyperliquid: the button offers to add funds there instead of failing.
  const fundsUrl = o.mode === 'testnet' ? 'https://app.hyperliquid-testnet.xyz/portfolio' : 'https://app.hyperliquid.xyz/portfolio';
  go.addEventListener(
    'click',
    (e) => {
      if (!go.dataset.funds) return;
      e.stopImmediatePropagation();
      window.open(fundsUrl, '_blank', 'noopener');
    },
    { capture: true },
  );

  afterUpdate = (p) => {
    priceNow.textContent = `Price ${formatPrice(o.mid())}`;
    amount.classList.toggle('is-long', long);
    amount.classList.toggle('is-short', !long);
    amountNote.textContent =
      p.size > 0
        ? `≈ ${roundSize(p.size, m.szDecimals)} ${m.coin} position · ${usd(p.notional)} at ${leverage}x`
        : o.available !== null
          ? `Margin in USDC · ${usd(o.available)} available`
          : 'Margin in USDC';
    const pctLev = m.maxLeverage > 1 ? ((leverage - 1) / (m.maxLeverage - 1)) * 100 : 0;
    levTrack.style.setProperty('--lev', `${pctLev}%`);
    levBubble.textContent = `${leverage}x`;
    const dist = moveToLiquidationPct(p.px, p.liq);
    const has = p.margin > 0;
    liqVal.textContent = has && p.liq ? formatPrice(p.liq) : has ? 'None in range' : '–';
    liqGap.textContent = has && dist !== null ? `${dist.toFixed(dist < 10 ? 1 : 0)}% away` : '';
    liqGap.className = `wpp-tk__gap ${dist === null ? '' : dist < 3 ? 'is-extreme' : dist < 8 ? 'is-high' : dist < 20 ? 'is-mid' : 'is-low'}`;
    feeLine.textContent = p.notional > 0 ? `Fee ≈ ${usd(p.fee)} · details` : 'Fee and details';
    // The amount box is as wide as what is typed, so the $ sits right against the number.
    marginIn.size = Math.max(1, (marginIn.value || marginIn.placeholder).length);
    const lacking = session.ready && o.available !== null && p.margin > 0 && p.margin > o.available;
    if (lacking) {
      go.dataset.funds = '1';
      go.disabled = false;
      go.className = 'wpp-tk__go is-funds';
      go.replaceChildren(document.createTextNode('Add funds on Hyperliquid ↗'));
    } else delete go.dataset.funds;
    paintExitBtn();
  };

  const net = box.querySelector('.wpp-tk__net');
  priceWrap.classList.add('wpp-tk__limit');
  box.replaceChildren(...(net ? [net] : []), head, sideSeg, amount, priceWrap, limitChips, levRow, info, exits, pad, more, foot);
  box.classList.add('is-pad');
  markTarget(marginIn);

  // ---- The full-screen ticket (v2): the page is the ticket, so the bottom bar steps aside (wallet/index.astro). The head carries the
  // side and the open interest, with the price and margin mode on the right; the leverage opens from a line under the amount; a slider
  // picks a share of what is available; the keypad is plain; the order type sits above a slide-to-confirm.
  box.classList.add('is-v2');
  const backBtn = el('button', 'wpp-tk__back');
  backBtn.type = 'button';
  backBtn.setAttribute('aria-label', 'Close');
  backBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
  backBtn.addEventListener('click', () => closeInsight());
  const sideBadge = el('span', 'wpp-tk__sidebadge', long ? 'Long' : 'Short');
  sideBadge.classList.add(long ? 'is-long' : 'is-short');
  nameLine.replaceChildren(nameLine.firstChild!, sideBadge);
  const oiLine = el('span', 'wpp-tk__oi', m.openInterestUsd ? `${compactUsd(m.openInterestUsd)} OI · up to ${m.maxLeverage}x` : `Up to ${m.maxLeverage}x`);
  whoText.replaceChildren(nameLine, oiLine);
  const headRight = el('div', 'wpp-tk__headright');
  const kindPill = pills.lastElementChild as HTMLElement;
  const crossPill = pills.childElementCount > 1 ? (pills.firstElementChild as HTMLElement) : null;
  headRight.append(priceNow, ...(crossPill ? [crossPill] : []));
  head.replaceChildren(who, headRight);

  const caption = el('p', 'wpp-tk__caption', 'Enter margin');
  amount.prepend(caption);

  // Leverage: one line under the amount ("12x leverage"); tapping it shows the slider, tapping again folds it away.
  const levToggle = el('button', 'wpp-tk__levtoggle');
  levToggle.type = 'button';
  levToggle.setAttribute('aria-expanded', 'false');
  levRow.hidden = true;
  levToggle.addEventListener('click', () => {
    levRow.hidden = !levRow.hidden;
    levToggle.setAttribute('aria-expanded', String(!levRow.hidden));
  });

  // A share of what is available, picked on a slider with stops at a quarter, a half and three quarters; the keypad still types any amount.
  const share = el('div', 'wpp-tk__share');
  const shareRange = el('input');
  shareRange.type = 'range';
  shareRange.min = '0';
  shareRange.max = '100';
  shareRange.step = '1';
  shareRange.value = '0';
  shareRange.setAttribute('aria-label', 'Share of the available margin');
  const shareTrack = el('div', 'wpp-tk__sharetrack');
  for (const stop of [25, 50, 75]) {
    const d = el('span', 'wpp-tk__stop');
    d.style.left = `${stop}%`;
    shareTrack.append(d);
  }
  shareTrack.append(shareRange);
  const shareFoot = el('div', 'wpp-tk__sharefoot');
  const marginText = el('span', '', '$0.00 margin');
  const availBtn = el('button', 'wpp-tk__avail2');
  availBtn.type = 'button';
  availBtn.title = 'Add funds on Hyperliquid';
  availBtn.textContent = o.available !== null ? `${usd(o.available)} available ⊕` : 'Add funds ⊕';
  availBtn.addEventListener('click', () => window.open(fundsUrl, '_blank', 'noopener'));
  shareFoot.append(marginText, availBtn);
  share.append(shareTrack, shareFoot);
  const availNow = o.available !== null && o.available > 0 ? o.available : null;
  shareRange.disabled = availNow === null;
  shareRange.addEventListener('input', () => {
    if (availNow === null) return;
    let v = Number(shareRange.value);
    // Snaps to a stop when close to it.
    for (const stop of [25, 50, 75, 100]) if (Math.abs(v - stop) <= 2) v = stop;
    shareRange.value = String(v);
    markTarget(marginIn);
    marginIn.value = v === 0 ? '' : (Math.floor(availNow * (v / 100) * 100) / 100).toFixed(2);
    update();
  });

  // The keypad without the shortcut column: the slider does that now.
  pad.querySelectorAll('.wpp-tk__key.is-side').forEach((k) => k.remove());
  pad.classList.add('is-plain');

  // Slide to confirm: the thumb is dragged to the end to place the order (a tap on the track does nothing, so an order is never sent by
  // accident). Keyboard: Enter or Space on the thumb. When the order cannot be placed the track shows why and the thumb stays put.
  const slide = el('div', 'wpp-tk__slide');
  const slideText = el('span', 'wpp-tk__slidetext');
  const thumb = el('button', 'wpp-tk__thumb');
  thumb.type = 'button';
  thumb.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17l5-5-5-5M13 17l5-5-5-5"/></svg>';
  slide.append(slideText, thumb);
  const slideReady = (): boolean => !go.disabled;
  const fire = (): void => {
    if (!slideReady()) return;
    go.click();
  };
  let sx = 0;
  let sdx = 0;
  let sid: number | null = null;
  const maxX = (): number => Math.max(0, slide.clientWidth - thumb.offsetWidth - 8);
  const place = (x: number, animate: boolean): void => {
    thumb.style.transition = animate ? 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)' : 'none';
    thumb.style.transform = `translate3d(${x}px, 0, 0)`;
    slide.style.setProperty('--slid', `${maxX() > 0 ? x / maxX() : 0}`);
  };
  thumb.addEventListener('pointerdown', (e) => {
    if (!slideReady()) return;
    sid = e.pointerId;
    sx = e.clientX;
    sdx = 0;
    thumb.setPointerCapture?.(e.pointerId);
  });
  thumb.addEventListener('pointermove', (e) => {
    if (e.pointerId !== sid) return;
    sdx = Math.max(0, Math.min(maxX(), e.clientX - sx));
    place(sdx, false);
  });
  const release = (e: PointerEvent): void => {
    if (e.pointerId !== sid) return;
    sid = null;
    if (sdx >= maxX() * 0.9 && maxX() > 0) {
      place(maxX(), true);
      try {
        navigator.vibrate?.(12);
      } catch {
        // no vibration here
      }
      fire();
      window.setTimeout(() => place(0, true), 700);
    } else place(0, true);
  };
  thumb.addEventListener('pointerup', release);
  thumb.addEventListener('pointercancel', release);
  // A tap does not place the order: the thumb nudges, to show it has to be slid. Keyboard users (Enter or Space on the thumb, a click
  // with no pointer position) confirm directly, as a slide cannot be done from a keyboard.
  thumb.addEventListener('click', (e) => {
    if ((e as MouseEvent).detail === 0) fire();
    else if (sdx < 4) {
      place(28, true);
      window.setTimeout(() => place(0, true), 260);
    }
  });
  go.classList.add('wpp-tk__go--hidden');

  const kindRow = el('div', 'wpp-tk__kindrow');
  kindRow.append(kindPill);

  const v2Paint = afterUpdate;
  afterUpdate = (p) => {
    v2Paint?.(p);
    levToggle.textContent = `${leverage}x leverage ⇅`;
    marginText.textContent = `${usd(p.margin)} margin`;
    if (availNow !== null && sid === null) {
      const pct = Math.max(0, Math.min(100, Math.round((p.margin / availNow) * 100)));
      if (document.activeElement !== shareRange) shareRange.value = String(pct);
      shareTrack.style.setProperty('--share', `${pct}%`);
    }
    const ready = slideReady();
    slide.classList.toggle('is-ready', ready);
    slide.classList.toggle('is-long', long);
    slide.classList.toggle('is-short', !long);
    slideText.textContent = go.dataset.funds ? 'Add funds on Hyperliquid' : ready ? (session.ready ? `Slide to ${long ? 'long' : 'short'} ${m.coin} ${leverage}x` : 'Slide to enable trading') : p.margin > 0 ? (problem.textContent || 'Check the amount') : 'Enter margin';
    thumb.setAttribute('aria-label', slideText.textContent);
    thumb.disabled = !ready;
  };
  // Adding funds is a plain tap, not a slide.
  slide.addEventListener('click', (e) => {
    if (go.dataset.funds && e.target !== thumb) window.open(fundsUrl, '_blank', 'noopener');
  });

  box.replaceChildren(...(net ? [net] : []), backBtn, head, amount, levToggle, levRow, priceWrap, limitChips, info, exits, share, pad, more, kindRow, slide, foot);

  paintExitChips();
  setKind('market');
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
