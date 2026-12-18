/**
 * Transfer between Spot cash (USDC in this wallet) and Perps cash, laid out the simple way: two cash boxes with an arrow,
 * "Switch" to turn the direction round, an amount with Min / 25% / 50% / 100%, and one button. The cost is said under the amount.
 *   Spot -> Perps   Circle CCTP from Arbitrum, about a minute, fee about $0.20 (the Add funds amount step, prefilled).
 *   Perps -> Spot   Hyperliquid withdrawal, 3-5 minutes, $1 fee (the Withdraw amount step, prefilled).
 * USDC sitting in the Hyperliquid spot balance is offered as a one-tap, free move into Perps (walletPerpsSpot.ts).
 */
import { closeInsight, openInsight } from './walletInsights';
import { hlBalances, instantMove } from './walletPerpsSpot';

type Place = 'wallet' | 'perps' | 'spot';

/** How a move from one place to another happens, and what it costs. Pure. */
export function routeOf(from: Place, to: Place): { kind: 'instant' | 'deposit' | 'withdraw' | 'none'; note: string } {
  if (from === to) return { kind: 'none', note: 'Pick two different places.' };
  if ((from === 'perps' && to === 'spot') || (from === 'spot' && to === 'perps')) return { kind: 'instant', note: 'Instant · no fee' };
  if (from === 'wallet' && to === 'perps') return { kind: 'deposit', note: 'Arrives in about a minute · fee about $0.20' };
  if (from === 'perps' && to === 'wallet') return { kind: 'withdraw', note: 'Arrives in 3–5 minutes · $1 fee' };
  return { kind: 'none', note: 'Move it through Perps.' };
}

/** The minimum each way: Circle's smallest deposit, and just over Hyperliquid's $1 withdrawal fee. */
export const MIN_MOVE: Readonly<Record<'deposit' | 'withdraw', number>> = { deposit: 1, withdraw: 1.01 };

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
  /** Hands the move to the Funds sheet's amount step, prefilled. */
  funds: (tab: 'deposit' | 'withdraw', amount: string) => void;
  onDone: () => void;
  /** Which way it opens: Spot to Perps (default) or Perps to Spot. */
  toPerps?: boolean;
}

export function openTransfer(o: TransferOptions): void {
  let toPerps = o.toPerps ?? true;
  const bal = { wallet: null as number | null, perps: null as number | null, spot: null as number | null };
  let busy = false;

  const box = el('div', 'wpp-xfer');
  const head = el('div', 'wpp-xfer__head');
  const title = el('strong', 'wpp-xfer__title');
  const sw = el('button', 'wpp-xfer__switch', '⇄ Switch');
  sw.type = 'button';
  head.append(title, sw);

  const cash = (): { box: HTMLElement; name: HTMLElement; value: HTMLElement } => {
    const b = el('div', 'wpp-xfer__cash');
    const name = el('span', 'wpp-xfer__cash-name');
    const value = el('strong', 'wpp-xfer__cash-value');
    b.append(name, value);
    return { box: b, name, value };
  };
  const left = cash();
  const right = cash();
  right.box.classList.add('is-right');
  const arrow = el('span', 'wpp-xfer__arrow', '→');
  arrow.setAttribute('aria-hidden', 'true');
  const pair = el('div', 'wpp-xfer__pair');
  pair.append(left.box, arrow, right.box);

  const amountWrap = el('label', 'wpp-xfer__amount');
  const cur = el('span', 'wpp-xfer__cur', '$');
  const input = el('input', 'wapp__input');
  input.inputMode = 'decimal';
  input.placeholder = '0';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Amount in USDC');
  amountWrap.append(cur, input, el('span', 'wpp-xfer__hint', 'Enter amount'));

  const chips = el('div', 'wpp-xfer__chips');
  const from = (): number | null => (toPerps ? bal.wallet : bal.perps);
  const kind = (): 'deposit' | 'withdraw' => (toPerps ? 'deposit' : 'withdraw');
  for (const [label, share] of [['Min', 0], ['25%', 0.25], ['50%', 0.5], ['100%', 1]] as const) {
    const c = el('button', 'wpp-xfer__chip', label);
    c.type = 'button';
    c.addEventListener('click', () => {
      const b = from();
      if (b === null) return;
      const v = share === 0 ? MIN_MOVE[kind()] : Math.floor(b * share * 100) / 100;
      input.value = v > 0 ? v.toFixed(2) : '';
      check();
    });
    chips.append(c);
  }

  const note = el('p', 'wpp-xfer__note');
  const go = el('button', 'wpp-xfer__go');
  go.type = 'button';
  const extra = el('div', 'wpp-xfer__extra');
  const said = el('p', 'wpp-tk__status');
  said.setAttribute('role', 'status');
  box.append(head, pair, amountWrap, chips, note, go, extra, said);

  function check(): void {
    const n = Number(input.value);
    const b = from();
    const typed = input.value.trim() !== '';
    let why: string | null = null;
    if (typed && !(n > 0)) why = 'Enter an amount.';
    else if (typed && b !== null && n > b + 1e-9) why = `You have ${usd(b)} in ${toPerps ? 'Spot' : 'Perps'} cash.`;
    else if (typed && n < MIN_MOVE[kind()]) why = toPerps ? 'Move at least $1.' : 'Move more than the $1 fee.';
    note.textContent = why ?? routeOf(toPerps ? 'wallet' : 'perps', toPerps ? 'perps' : 'wallet').note;
    note.classList.toggle('is-problem', why !== null);
    go.disabled = busy || why !== null || !typed;
    go.textContent = !typed ? 'Enter amount' : why ? why : `Move ${usd(n)} to ${toPerps ? 'Perps' : 'Spot'}`;
  }
  input.addEventListener('input', check);

  function draw(): void {
    title.textContent = toPerps ? 'Spot to Perps' : 'Perps to Spot';
    const [l, r] = toPerps ? [['Spot cash', bal.wallet], ['Perps cash', bal.perps]] as const : [['Perps cash', bal.perps], ['Spot cash', bal.wallet]] as const;
    left.name.textContent = l[0];
    left.value.textContent = usd(l[1]);
    right.name.textContent = r[0];
    right.value.textContent = usd(r[1]);
    // USDC left in the Hyperliquid spot balance: one free tap brings it into Perps.
    extra.replaceChildren();
    if (bal.spot !== null && bal.spot >= 0.01) {
      const b = el('button', 'wpp-xfer__free', `Also ${usd(bal.spot)} on Hyperliquid Spot · move to Perps free`);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (busy) return;
        busy = true;
        said.textContent = 'Confirm in your wallet…';
        instantMove({ account: o.account, provider: o.provider, testnet: o.testnet, toPerp: true })
          .then((m) => {
            said.textContent = m;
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
      extra.append(b);
    }
    check();
  }
  sw.addEventListener('click', () => {
    toPerps = !toPerps;
    input.value = '';
    draw();
  });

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
    if (busy || go.disabled) return;
    const amount = (Math.floor(Number(input.value) * 100) / 100).toFixed(2);
    closeInsight();
    window.setTimeout(() => o.funds(kind(), amount), 60);
  });

  draw();
  void read();
  openInsight({ label: 'Transfer', el: box });
}
