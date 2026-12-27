/**
 * Alerts for a phone that has the Aretia app but no wallet signed in (owner 2026-12-27: having the app installed is enough). The phone
 * is its own "owner" in the alerts tables, named by a hash of its Firebase registration token, so the scheduled check treats it like
 * anyone else. Only the phone knows its token, so the token is what lets it change or stop its own alerts.
 */
import type { ChainId } from '../core/types.js';

const PREFIX = 'device:';
export const isDeviceOwner = (owner: string): boolean => owner.startsWith(PREFIX);

/** The owner name of a phone: "device:" and the first 48 hex digits of its token's SHA-256. */
export async function deviceOwner(token: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return PREFIX + [...h.subarray(0, 24)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Watchlist tokens a phone without a wallet may have watched. */
export const MAX_DEVICE_FAVOURITES = 30;

/** The big coins every such phone hears about when they move, beside its own watchlist (their wrapped tokens, which have a price and a chart). */
export const DEVICE_COINS: readonly { chain: ChainId; address: string; symbol: string; icon: null }[] = [
  { chain: 'solana', address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', icon: null },
  { chain: 'ethereum', address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', symbol: 'ETH', icon: null },
  { chain: 'bnb', address: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', symbol: 'BNB', icon: null },
];
