/**
 * What fills the two free spaces on Discover on computers (owner 2026-12-21):
 * - joinCell: beside 24H VOLUME and 24H TXNS. A visitor is asked to join; a member gets Add money and Invite friends.
 * - extrasStrip: at the right of the filters. Three live movers (market/movers.ts) and the person's own currency.
 */
import { pickMovers, type Mover } from '../swings/market/movers.js';
import { compactUsd, formatChange, type MarketRow } from '../swings/market/types.js';
import { CURRENCIES, CURRENCY_EVENT, currency, formatFiat, guessCurrency, loadRates, setCurrency } from './walletCurrency';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Nobody is signed in. A remembered wallet that is still reconnecting (data-restoring) does not count as signed out, so a member never sees Join on a refresh. */
export const signedOut = (): boolean => document.querySelector<HTMLElement>('[data-wapp]')?.dataset.connected !== 'true' && !document.documentElement.hasAttribute('data-restoring');

/** Runs `fn` whenever someone signs in or out. */
export function onSignInChange(fn: () => void): void {
  const watch = new MutationObserver(fn);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-restoring'] });
  const app = document.querySelector('[data-wapp]');
  if (app) watch.observe(app, { attributes: true, attributeFilter: ['data-connected'] });
}

function cellButton(text: string, main: boolean, onClick: () => void): HTMLButtonElement {
  const b = h('button', `wapp-dx__btn${main ? ' wapp-dx__btn--main' : ''}`, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export function joinCell(): HTMLElement {
  const out = signedOut();
  const cell = h('div', 'wapp-mt__stat wapp-dx__join');
  const words = h('span', 'wapp-dx__words');
  if (out) {
    words.append(h('strong', '', 'Start with just your email'), h('span', 'wapp__fine', 'You keep your own keys'));
    cell.append(words, cellButton('Join free', true, () => document.querySelector<HTMLElement>('header.nav .aw-connect-btn')?.click()));
  } else {
    words.append(h('strong', '', 'Invite friends'), h('span', 'wapp__fine', "Get 20% of Aretia's fee on their swaps"));
    cell.append(words, cellButton('Invite', false, () => { location.hash = '#/referrals'; }), cellButton('Add money', true, () => document.querySelector<HTMLElement>('[data-dash-deposit]')?.click()));
  }
  return cell;
}

const LABEL: Record<Mover['kind'], string> = { gainer: 'Top gainer', traded: 'Most traded', new: 'Just listed' };
const TIP: Record<Mover['kind'], string> = {
  gainer: 'The biggest 24-hour rise among the tokens in this list with real liquidity and trading. Picked by rule, not paid for, and not a recommendation.',
  traded: 'The most traded token in this list over 24 hours, leaving out wrapped coins and dollar coins. Picked by rule, not paid for, and not a recommendation.',
  new: 'The newest token in this list, listed within the last day. New tokens are the riskiest. Picked by rule, not paid for, and not a recommendation.',
};

function age(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? `${min}m old` : `${Math.round(min / 60)}h old`;
}

function moverPill(m: Mover, onOpen: (r: MarketRow) => void): HTMLElement {
  const b = h('button', 'wapp-dx__mover');
  b.type = 'button';
  b.title = TIP[m.kind];
  b.append(h('span', 'wapp__fine', LABEL[m.kind]));
  if (m.row.icon) {
    const img = h('img', 'wapp-dx__pic');
    img.src = m.row.icon;
    img.alt = '';
    img.width = 18;
    img.height = 18;
    img.addEventListener('error', () => img.remove());
    b.append(img);
  }
  b.append(h('strong', '', m.row.symbol));
  if (m.kind === 'gainer') b.append(h('span', 'wapp-dx__up', formatChange(m.row.change.h24)));
  else b.append(h('span', 'wapp__fine', m.kind === 'traded' ? compactUsd(m.row.volume24hUsd) : age(m.row.ageMs ?? 0)));
  b.addEventListener('click', () => onOpen(m.row));
  return b;
}

/** The currency picker, with what one US dollar is worth in the chosen currency (or, in dollars, in the one this device's region uses). */
function currencyBox(): HTMLElement {
  const box = h('label', 'wapp-dx__cur');
  box.title = 'The currency your balance is shown in. Token prices stay in US dollars. Daily reference rates.';
  const rate = h('span', 'wapp__fine');
  const sel = h('select', 'wapp__input');
  sel.setAttribute('aria-label', 'Your currency');
  for (const [code, name] of CURRENCIES) {
    const o = h('option', '', code);
    o.value = code;
    o.title = name;
    sel.append(o);
  }
  const show = (): void => {
    const c = currency();
    sel.value = c;
    const other = c === 'USD' ? guessCurrency() : c;
    const one = other === 'USD' ? null : formatFiat(1, other);
    rate.textContent = one ? `US$1 = ${one}` : 'Your currency';
  };
  sel.addEventListener('change', () => setCurrency(sel.value));
  const onChange = (): void => {
    if (box.isConnected) show();
    else window.removeEventListener(CURRENCY_EVENT, onChange);
  };
  window.addEventListener(CURRENCY_EVENT, onChange);
  show();
  if (currency() !== 'USD' || guessCurrency() !== 'USD') void loadRates().then(show);
  box.append(rate, sel);
  return box;
}

export interface ExtrasStrip { element: HTMLElement; update(rows: readonly MarketRow[]): void }

export function extrasStrip(onOpen: (r: MarketRow) => void): ExtrasStrip {
  const element = h('div', 'wapp-dx');
  const movers = h('div', 'wapp-dx__movers');
  element.append(movers, currencyBox());
  let drawn = '';
  return {
    element,
    update(rows) {
      const picks = pickMovers(rows);
      const key = JSON.stringify(picks.map((m) => [m.kind, m.row.chain, m.row.address, m.row.icon, m.row.change.h24, m.row.volume24hUsd, m.row.ageMs]));
      if (key === drawn) return;
      drawn = key;
      movers.replaceChildren(...picks.map((m) => moverPill(m, onOpen)));
    },
  };
}
