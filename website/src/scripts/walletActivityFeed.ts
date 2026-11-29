/**
 * The Activity page's feed of what this wallet did on Solana: filter chips (All, Buys, Sells, Received, Sent, Failed) with counts,
 * days as headings, and one row per transaction saying in plain words what happened, what it was worth and when. Tapping a row about
 * a token opens that token's chart; the small arrow opens the transaction on the explorer. Built with DOM calls only.
 */
import type { TradeRow } from './walletTrades';

export type FeedFilter = 'all' | 'buys' | 'sells' | 'in' | 'out' | 'failed';

export const FILTERS: { id: FeedFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'buys', label: 'Buys' },
  { id: 'sells', label: 'Sells' },
  { id: 'in', label: 'Received' },
  { id: 'out', label: 'Sent' },
  { id: 'failed', label: 'Failed' },
];

/** Whether a row belongs under a filter. Pure. */
export function matches(t: Pick<TradeRow, 'ok' | 'kind'>, f: FeedFilter): boolean {
  if (f === 'all') return true;
  if (f === 'failed') return !t.ok;
  if (!t.ok) return false;
  return f === 'buys' ? t.kind === 'bought' : f === 'sells' ? t.kind === 'sold' : f === 'in' ? t.kind === 'received' : t.kind === 'sent';
}

/** "Today", "Yesterday", or a date such as "28 Nov" (with the year when it is not this year). Pure. */
export function dayLabel(seconds: number | null, now = Date.now()): string {
  if (seconds === null) return 'Date unknown';
  const d = new Date(seconds * 1000);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date(now)) - start(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}

export interface FeedDeps {
  formatAmount: (n: number) => string;
  formatUsd: (n: number) => string;
  /** Opens a token's chart and details. */
  openToken: (mint: string, symbol: string) => void;
  explorerUrl: (signature: string) => string;
}

interface Said {
  tone: 'buy' | 'sell' | 'in' | 'out' | 'move' | 'fail';
  title: string;
  sub: string;
  value: string;
  token: { mint: string; symbol: string } | null;
}

const sig3 = (n: number): string => n.toLocaleString('en-US', { maximumSignificantDigits: 3, maximumFractionDigits: 12 });

/** What one transaction did, in words. Pure apart from the formatters given. */
export function describe(t: TradeRow, d: Pick<FeedDeps, 'formatAmount' | 'formatUsd'>): Said {
  const leg = (l: { amount: number; symbol: string }): string => `${d.formatAmount(l.amount)} ${l.symbol}`;
  if (!t.ok) return { tone: 'fail', title: 'Failed transaction', sub: 'It did not go through; nothing changed', value: '', token: null };
  if (!t.read) return { tone: 'move', title: 'Transaction', sub: 'Details not available from the node yet', value: '', token: null };
  if ((t.kind === 'bought' || t.kind === 'sold') && t.token && t.quote) {
    const each = t.price.usd !== null ? `$${sig3(t.price.usd)} each` : t.price.inQuote !== null ? `${sig3(t.price.inQuote)} ${t.quote.symbol} each` : '';
    const paid = t.kind === 'bought' ? `Paid ${leg(t.quote)}` : `Got ${leg(t.quote)}`;
    return {
      tone: t.kind === 'bought' ? 'buy' : 'sell',
      title: `${t.kind === 'bought' ? 'Bought' : 'Sold'} ${leg(t.token)}`,
      sub: [each, paid].filter(Boolean).join(' · '),
      value: t.price.valueUsd !== null ? d.formatUsd(t.price.valueUsd) : '',
      token: { mint: t.token.mint, symbol: t.token.symbol },
    };
  }
  if (t.kind === 'swapped' && t.token && t.quote) return { tone: 'move', title: `Swapped ${leg(t.token)}`, sub: `For ${leg(t.quote)}`, value: '', token: { mint: t.quote.mint, symbol: t.quote.symbol } };
  if (t.kind === 'received' && t.token) return { tone: 'in', title: `Received ${leg(t.token)}`, sub: 'Into this wallet', value: '', token: { mint: t.token.mint, symbol: t.token.symbol } };
  if (t.kind === 'sent' && t.token) return { tone: 'out', title: `Sent ${leg(t.token)}`, sub: 'Out of this wallet', value: '', token: { mint: t.token.mint, symbol: t.token.symbol } };
  const parts = [...t.spent.map((l) => `−${leg(l)}`), ...t.gained.map((l) => `+${leg(l)}`)];
  return { tone: 'move', title: 'Other activity', sub: parts.length > 0 ? parts.join(', ') : 'No change to your balances', value: '', token: null };
}

const ICON: Record<Said['tone'], string> = {
  buy: 'M12 5v14M6 13l6 6 6-6',
  sell: 'M12 19V5M6 11l6-6 6 6',
  in: 'M5 12h14M13 6l6 6-6 6',
  out: 'M19 12H5M11 6l-6 6 6 6',
  move: 'M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',
  fail: 'M6 6l12 12M18 6L6 18',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function svg(d: string, size = 18): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  for (const part of d.split('M').filter(Boolean)) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M${part}`);
    s.append(p);
  }
  return s;
}

let current: FeedFilter = 'all';

/** The feed for `rows`, newest first. Redraws itself when a filter is chosen; the choice is kept while the page is open. */
export function activityFeed(rows: readonly TradeRow[], deps: FeedDeps, now = Date.now()): HTMLElement {
  const root = el('div', 'wapp-af');
  const chips = el('div', 'wapp-af__chips');
  chips.setAttribute('role', 'tablist');
  chips.setAttribute('aria-label', 'Show');
  const list = el('div', 'wapp-af__list');
  root.append(chips, list);

  const draw = (): void => {
    chips.replaceChildren();
    for (const f of FILTERS) {
      const n = rows.filter((t) => matches(t, f.id)).length;
      if (f.id !== 'all' && n === 0) continue;
      const b = el('button', 'wapp-af__chip');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(current === f.id));
      b.append(el('span', '', f.label), el('small', '', String(n)));
      b.addEventListener('click', () => {
        current = f.id;
        draw();
      });
      chips.append(b);
    }
    list.replaceChildren();
    const shown = rows.filter((t) => matches(t, current));
    if (shown.length === 0) {
      list.append(el('p', 'wapp-af__empty', 'Nothing here yet.'));
      return;
    }
    let day = '';
    let group: HTMLElement | null = null;
    for (const t of shown) {
      const label = dayLabel(t.time, now);
      if (label !== day || !group) {
        day = label;
        list.append(el('h3', 'wapp-af__day', label));
        group = el('ul', 'wapp-af__group');
        list.append(group);
      }
      const said = describe(t, deps);
      const li = el('li', `wapp-af__row is-${said.tone}`);
      const main = el(said.token ? 'button' : 'div', 'wapp-af__main');
      if (main instanceof HTMLButtonElement) {
        main.type = 'button';
        main.setAttribute('aria-label', `${said.title}. Open ${said.token!.symbol}`);
        const tok = said.token!;
        main.addEventListener('click', () => deps.openToken(tok.mint, tok.symbol));
      }
      const icon = el('span', 'wapp-af__icon');
      icon.append(svg(ICON[said.tone]));
      const text = el('span', 'wapp-af__text');
      text.append(el('strong', '', said.title), el('small', '', said.sub));
      const side = el('span', 'wapp-af__side');
      if (said.value) side.append(el('strong', '', said.value));
      side.append(el('small', '', t.time ? new Date(t.time * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''));
      main.append(icon, text, side);
      const tx = el('a', 'wapp-af__tx');
      tx.href = deps.explorerUrl(t.signature);
      tx.target = '_blank';
      tx.rel = 'noopener noreferrer';
      tx.setAttribute('aria-label', 'View the transaction');
      tx.title = 'View the transaction';
      tx.append(svg('M7 17L17 7M9 7h8v8', 16));
      li.append(main, tx);
      group.append(li);
    }
  };
  draw();
  return root;
}
