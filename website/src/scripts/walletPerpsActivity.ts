/**
 * Perps in the Activity page: the followed Hyperliquid account's orders (one row per order, its fills summed), by day, with the profit or
 * loss of each close after fees and the total over the list. Tapping a row opens that market on the Perps page. Shown only while Perps is
 * listed (Labs) and an account is followed (a connected Ethereum-style wallet or an address pasted on the Perps page). Read only.
 */
import { perpActivity, perpActivityTotal, type PerpActivityRow } from '../swings/perps/activity.js';
import { createHlAccountClient, type HlAccountClient } from '../swings/perps/hyperliquid.js';
import { formatPrice } from '../swings/market/types.js';
import { dayLabel } from './walletActivityFeed';
import { coinPic } from './walletPerpsPic';
import { listSkeleton } from '../lib/loader';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const money = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clock = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const size = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

function row(r: PerpActivityRow): HTMLElement {
  const b = el('button', 'wpp-act__row');
  b.type = 'button';
  const closing = r.pnl !== null;
  const text = el('span', 'wpp-act__text');
  const long = /long/i.test(r.dir);
  text.append(el('strong', '', `${r.dir} ${r.coin}`), el('small', '', `${size(r.size)} at ${formatPrice(r.px)} · fee $${r.fee.toFixed(2)} · ${clock(r.time)}`));
  const side = el('span', 'wpp-act__side');
  if (closing) side.append(el('strong', r.pnl! >= 0 ? 'is-up' : 'is-down', money(r.pnl!)));
  else side.append(el('span', `wpp-act__tag ${long ? 'is-up' : 'is-down'}`, long ? 'Long' : 'Short'));
  b.append(coinPic(r.coin, 36), text, side);
  b.setAttribute('aria-label', `${r.dir} ${r.coin}, ${size(r.size)} at ${formatPrice(r.px)}${closing ? `, ${money(r.pnl!)}` : ''}`);
  b.addEventListener('click', () => (location.hash = `#/perps/${encodeURIComponent(r.coin)}`));
  return b;
}

/** Draws the perps part of Activity into `host` for `address`, or hides it when there is no account to follow. */
export async function renderPerpsActivity(host: HTMLElement, o: { address: string | null; testnet: boolean; client?: HlAccountClient }): Promise<void> {
  if (!o.address) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  const head = el('div', 'wpp-act__head');
  const title = el('h2', 'wapp__h2', 'Perps');
  const sub = el('p', 'wpp-act__sub', `Your orders on Hyperliquid${o.testnet ? ' (test network)' : ''}`);
  const titles = el('div');
  titles.append(title, sub);
  const total = el('div', 'wpp-act__total');
  head.append(titles, total);
  const list = el('div', 'wpp-act__list');
  if (host.dataset.for !== o.address) list.append(listSkeleton(4, 'Loading perps orders'));
  else {
    const old = host.querySelector('.wpp-act__list');
    if (old) list.append(...Array.from(old.childNodes));
  }
  host.replaceChildren(head, list);
  host.dataset.for = o.address;
  try {
    const client = o.client ?? createHlAccountClient({ testnet: o.testnet });
    const rows = perpActivity(await client.fills(o.address));
    list.replaceChildren();
    if (rows.length === 0) {
      list.append(el('p', 'wpp__empty', 'No perps orders yet.'));
      return;
    }
    const t = perpActivityTotal(rows);
    total.className = `wpp-act__total ${t.pnl >= 0 ? 'is-up' : 'is-down'}`;
    total.append(el('strong', '', money(t.pnl)), el('small', '', `after fees, ${rows.length} orders`));
    let day = '';
    for (const r of rows) {
      const d = dayLabel(r.time / 1000);
      if (d !== day) {
        day = d;
        list.append(el('h3', 'wpp-act__day', d));
      }
      list.append(row(r));
    }
  } catch {
    list.replaceChildren(el('p', 'wpp__empty', 'Hyperliquid did not answer. Open Activity again to try once more.'));
  }
}
