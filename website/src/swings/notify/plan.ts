/**
 * Which messages a person is owed right now. Pure: given what they watch (favourites with a baseline, price orders) and
 * today's prices, it says what to send and what to remember afterwards. The same rules as the page's own alerts: a
 * favourite is reported when it has moved the chosen percentage from its baseline (and then the baseline moves), and a
 * price order is reported once, when its price is reached.
 */
import type { ChainId } from '../core/types.js';
import { evaluateMoves, watchKey, type WatchedPrice } from '../account/priceAlerts.js';
import { evaluateOrders, type PriceOrder } from '../account/priceOrders.js';
import { formatPrice } from '../market/types.js';
import { cleanText } from '../tokens/safeText.js';

/**
 * A token symbol as it may appear in a message. Symbols are chosen by whoever made the token, and some apps turn anything that
 * looks like a link or a username into one, so the characters that make a link (. / : @ #) and invisible ones are taken out.
 */
export function messageSymbol(symbol: string): string {
  return cleanText(symbol, 40).replace(/[./:@#\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20) || 'Token';
}

export interface WatchedFavourite {
  chain: ChainId;
  address: string;
  symbol: string;
  icon: string | null;
  /** Watched because this wallet bought it through Aretia (its saved swaps), not because it was starred. */
  bought?: boolean;
}

export interface OwnerWatch {
  movePct: number;
  favourites: readonly WatchedFavourite[];
  orders: readonly PriceOrder[];
  /** Baselines kept from earlier runs, by `watchKey`. */
  baselines: Readonly<Record<string, number>>;
}

export interface PlannedMessage {
  kind: 'move' | 'order' | 'launch' | 'buy' | 'liquidity' | 'gift' | 'trending' | 'liquidation' | 'signin';
  title: string;
  body: string;
  /** A path on this site that opens the token's page. */
  url: string;
  /** The token's picture (https only), shown large on the right of a phone notification. */
  image?: string | null;
}

/** A picture address a notification may show: https, plain, not too long. Anything else is dropped. */
export function notificationImage(u: unknown): string | null {
  if (typeof u !== 'string' || u.length > 500 || !u.startsWith('https://')) return null;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}

export interface OwnerPlan {
  messages: PlannedMessage[];
  /** The baselines to keep (replaces what was kept). */
  baselines: Record<string, number>;
  /** Orders whose price was reached, to be marked so they are not sent again. */
  hitOrders: { id: string; price: number }[];
}

/** More than this many messages in one run is shown as one line: a busy market must not flood a phone. */
export const MAX_MESSAGES_PER_RUN = 5;

export function planForOwner(w: OwnerWatch, prices: Readonly<Record<string, number | null>>, now: number, max = MAX_MESSAGES_PER_RUN): OwnerPlan {
  const items: WatchedPrice[] = w.favourites.map((f) => ({ chain: f.chain, address: f.address, symbol: f.symbol, icon: f.icon, priceUsd: prices[watchKey(f.chain, f.address)] ?? null }));
  const moves = evaluateMoves(items, w.baselines, w.movePct, now);
  const boughtKeys = new Set(w.favourites.filter((f) => f.bought).map((f) => watchKey(f.chain, f.address)));
  const hits = evaluateOrders(w.orders, prices);

  const all: PlannedMessage[] = [
    ...hits.map(({ order, price }): PlannedMessage => ({ kind: 'order', title: `${messageSymbol(order.symbol)} reached ${formatPrice(order.targetUsd)}`, body: `Your ${order.side} price. Now ${formatPrice(price)}.`, url: `/wallet/${order.chain}/${order.address}`, image: notificationImage(order.icon) })),
    ...moves.alerts.map((a): PlannedMessage => {
      const bought = boughtKeys.has(watchKey(a.chain, a.address));
      return {
        kind: 'move',
        title: `${messageSymbol(a.symbol)} ${a.movePct > 0 ? '▲ +' : '▼ '}${a.movePct.toFixed(1)}%`,
        body: `${formatPrice(a.price)}, was ${formatPrice(a.baseline)}${bought ? ' · you bought this' : ''}`,
        url: `/wallet/${a.chain}/${a.address}`,
        image: notificationImage(a.icon),
      };
    }),
  ];
  const messages = all.slice(0, max);
  if (all.length > max) messages.push({ kind: 'move', title: `${all.length - max} more price alerts`, body: 'Open Aretia to see all of them.', url: '/wallet#/favourites' });
  return { messages, baselines: moves.baselines, hitOrders: hits.map((h) => ({ id: h.order.id, price: h.price })) };
}

