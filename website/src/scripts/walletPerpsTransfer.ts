/**
 * One Transfer window for the perps account, in the way exchanges do it: From ▾ ⇅ To ▾, an amount with Max, one button.
 * Three places money can be: Wallet (USDC in this wallet on Arbitrum), Perps and Hyperliquid Spot. The route is picked for the
 * person, with its cost and time said before they press Transfer:
 *   Perps <-> Spot     Hyperliquid's own transfer: instant, no fee (walletPerpsSpot.ts).
 *   Wallet -> Perps    Circle CCTP, about a minute, fee about $0.20 (the Add funds amount step, prefilled).
 *   Perps -> Wallet    Hyperliquid withdrawal, 3-5 minutes, $1 fee (the Withdraw amount step, prefilled).
 * Wallet <-> Spot has no direct route; the window says to go through Perps.
 */
import { closeInsight, openInsight } from './walletInsights';
import { hlBalances, instantMove } from './walletPerpsSpot';

type Place = 'wallet' | 'perps' | 'spot';
const NAMES: Record<Place, string> = { wallet: 'Wallet', perps: 'Perps', spot: 'Spot' };
const SUBS: Record<Place, string> = { wallet: 'USDC in your wallet', perps: 'Trade perpetuals', spot: 'Hyperliquid spot balance' };

/** How a move from one place to another happens, and what it costs. Pure. */
export function routeOf(from: Place, to: Place): { kind: 'instant' | 'deposit' | 'withdraw' | 'none'; note: string } {
  if (from === to) return { kind: 'none', note: 'Pick two different places.' };
  if ((from === 'perps' && to === 'spot') || (from === 'spot' && to === 'perps')) return { kind: 'instant', note: 'Instant · no fee' };
  if (from === 'wallet' && to === 'perps') return { kind: 'deposit', note: 'About 1 minute · fee about $0.20 + a little ETH gas' };
  if (from === 'perps' && to === 'wallet') return { kind: 'withdraw', note: '3–5 minutes · $1 Hyperliquid fee' };
  return { kind: 'none', note: 'Move it through Perps: Wallet ⇄ Perps ⇄ Spot.' };
}

const usd = (n: number | null): string => (n === null ? '…' : `$${n.toFixed(2)}`);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export interface TransferOptions {
  account: string;
  provider: Parameters<typeof instantMove>[0]['provider'];
  testnet: boolean;
  /** USDC in this wallet on Arbitrum, or null when unknown. */
  walletUsdc: () => Promise<number | null>;
  /** Hands Wallet <-> Perps to the Funds sheet's amount step, prefilled. */
  funds: (tab: 'deposit' | 'withdraw', amount: string) => void;
  onDone: () => void;
  from?: Place;
  to?: Place;
}

export function openTransfer(o: TransferOptions): void {
  let from: Place = o.from ?? 'wallet';
  let to: Place = o.to ?? 'perps';
  const bal: Record<Place, number | null> = { wallet: null, perps: null, spot: null };
  let busy = false;

  const box = el('div', 'wpp-xfer');
  const pick = (which: 'from' | 'to'): HTMLSelectElement => {
    const s = el('select', 'wpp-xfer__select');
    s.setAttribute('aria-label', which === 'from' ? 'From' : 'To');
    s.addEventListener('change', () => {
      const v = s.value as Place;
      if (which === 'from') {
        if (v === to) to = from;
        from = v;
      } else {
        if (v === from) from = to;
        to = v;
      }
      input.value = '';
      draw();
    });
    return s;
  };
  const fromSel = pick('from');
  const toSel = pick('to');
  const fromBal = el('small', 'wpp-xfer__bal');
  const toBal = el('small', 'wpp-xfer__bal');
  const swap = el('button', 'wpp-xfer__swap', '⇅');
  swap.type = 'button';
  swap.setAttribute('aria-label', 'Swap From and To');
  swap.addEventListener('click', () => {
    [from, to] = [to, from];
    input.value = '';
    draw();
  });
  const row = (label: string, sel: HTMLSelectElement, b: HTMLElement): HTMLElement => {
    const r = el('div', 'wpp-xfer__row');
    r.append(el('span', 'wpp-xfer__label', label), sel, b);
    return r;
  };
  const amountWrap = el('label', 'wpp-xfer__amount');
  const input = el('input', 'wapp__input');
  input.inputMode = 'decimal';
  input.placeholder = '0.00';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Amount in USDC');
  const max = el('button', 'wpp-tk__chip', 'Max');
  max.type = 'button';
  max.addEventListener('click', () => {
    const b = bal[from];
    if (b !== null) input.value = (Math.floor(b * 100) / 100).toFixed(2);
    check();
  });
  amountWrap.append(input, el('span', 'wpp-xfer__unit', 'USDC'), max);
  const note = el('p', 'wpp-xfer__note');
  const go = el('button', 'wpp-tk__go is-funds-go', 'Transfer');
  go.type = 'button';
  const said = el('p', 'wpp-tk__status');
  said.setAttribute('role', 'status');
  box.append(row('From', fromSel, fromBal), swap, row('To', toSel, toBal), amountWrap, note, go, said);

  function check(): void {
    const r = routeOf(from, to);
    const n = Number(input.value);
    const b = bal[from];
    let why: string | null = null;
    if (r.kind === 'none') why = r.note;
    else if (input.value.trim() && !(n > 0)) why = 'Enter an amount.';
    else if (b !== null && n > b + 1e-9) why = `You have ${usd(b)} in ${NAMES[from]}.`;
    else if (r.kind === 'withdraw' && input.value.trim() && n <= 1) why = 'Withdraw more than the $1 fee.';
    note.textContent = why ?? r.note;
    note.classList.toggle('is-free', r.kind === 'instant' && !why);
    note.classList.toggle('is-problem', why !== null && r.kind !== 'none' ? true : r.kind === 'none');
    go.disabled = busy || why !== null || !(n > 0);
    go.textContent = busy ? 'Confirm in your wallet…' : r.kind === 'instant' ? 'Transfer now' : 'Continue';
  }
  input.addEventListener('input', check);

  function draw(): void {
    for (const [sel, v] of [[fromSel, from], [toSel, to]] as const) {
      sel.replaceChildren(...(['wallet', 'perps', 'spot'] as const).map((p) => {
        const opt = el('option', '', `${NAMES[p]} — ${SUBS[p]}`);
        opt.value = p;
        opt.selected = p === v;
        return opt;
      }));
    }
    fromBal.textContent = `Available ${usd(bal[from])}`;
    toBal.textContent = `Balance ${usd(bal[to])}`;
    check();
  }

  const read = async (): Promise<void> => {
    const [hl, w] = await Promise.all([hlBalances(o.account, o.testnet).catch(() => null), o.walletUsdc().catch(() => null)]);
    if (hl) {
      bal.perps = hl.perps;
      bal.spot = hl.spot;
    }
    bal.wallet = w;
    draw();
  };

  go.addEventListener('click', () => {
    const r = routeOf(from, to);
    const amount = (Math.floor(Number(input.value) * 100) / 100).toFixed(2);
    if (busy || go.disabled) return;
    if (r.kind === 'deposit' || r.kind === 'withdraw') {
      closeInsight();
      window.setTimeout(() => o.funds(r.kind as 'deposit' | 'withdraw', amount), 60);
      return;
    }
    busy = true;
    said.textContent = '';
    check();
    instantMove({ account: o.account, provider: o.provider, testnet: o.testnet, toPerp: to === 'perps', amount })
      .then((m) => {
        said.textContent = m;
        input.value = '';
        o.onDone();
        return read();
      })
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : String(e ?? '');
        said.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled. Nothing moved.' : `Not moved: ${m.slice(0, 160)}`;
      })
      .finally(() => {
        busy = false;
        check();
      });
  });

  draw();
  void read();
  openInsight({ label: 'Transfer', el: box });
}
