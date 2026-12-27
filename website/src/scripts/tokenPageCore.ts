/**
 * The public token page (/token#/<chain>/<address>): its address scheme and the pure parts of what it shows.
 * Nothing here touches the network or the page, so every line is testable.
 *
 * Honesty rule: a fact is either read from a chain (and said so) or marked as not read. Nothing is guessed.
 */
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { normalizeTokenRef } from '../swings/core/token.js';
import { marketsHash, routeHash } from './walletRoute.js';

export { marketsHash, routeHash };

/** The networks a token page opens for. */
export const TOKEN_PAGE_CHAINS = ['solana', 'bnb', 'ethereum', 'polygon'] as const satisfies readonly ChainId[];
export type TokenPageChain = (typeof TOKEN_PAGE_CHAINS)[number];

export const TOKEN_PAGE_ORIGIN = 'https://aretiafinance.com';

export const isTokenPageChain = (v: unknown): v is TokenPageChain => (TOKEN_PAGE_CHAINS as readonly unknown[]).includes(v);

export const tokenPageHash = (chain: ChainId, address: string): string => `#/${chain}/${CHAINS[chain].kind === 'evm' ? address.toLowerCase() : address}`;

/** The shareable link for a token, with the site's address on the front. */
export const tokenPageUrl = (chain: ChainId, address: string, origin: string = TOKEN_PAGE_ORIGIN): string => `${origin}/token${tokenPageHash(chain, address)}`;

/** The path (relative) to open a token's page, for links inside the site. */
export const tokenPagePath = (chain: ChainId, address: string): string => `/token${tokenPageHash(chain, address)}`;

export const swapHash = (chain: ChainId, address: string): string => `#/swap/${chain}/${CHAINS[chain].kind === 'evm' ? address.toLowerCase() : address}`;

/** "#/swap/<chain>/<address>" to the token it names, or null. Any chain the wallet knows is accepted. */
export function parseSwapHash(hash: string): { chain: ChainId; address: string } | null {
  const m = /^#\/swap\/([a-z]+)\/([A-Za-z0-9]+)\/?$/.exec(hash.trim());
  if (!m) return null;
  const ref = normalizeTokenRef(m[1], m[2]);
  return ref ? { chain: ref.chain, address: ref.address } : null;
}


/** "#/swings/<chain>/<address>" to the token it names, or null for plain Markets and anything else. */
export function parseMarketsHash(hash: string): { chain: ChainId; address: string } | null {
  const m = /^#\/swings\/([a-z]+)\/([A-Za-z0-9]+)\/?$/.exec(hash.trim());
  if (!m) return null;
  const ref = normalizeTokenRef(m[1], m[2]);
  return ref ? { chain: ref.chain, address: ref.address } : null;
}

/** Whether the address bar is on Markets, with or without a token in it. */
export const isMarketsHash = (hash: string): boolean => hash === '#/swings' || hash.startsWith('#/swings/');

/** The clean path for a token open in Markets: "/wallet/<chain>/<address>". */
export const walletTokenPath = (chain: ChainId, address: string): string => `/wallet/${chain}/${CHAINS[chain].kind === 'evm' ? address.toLowerCase() : address}`;

export const shortAddress = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/**
 * The link and words the token page's Share button sends: the clean address that opens this token in Markets on any of the six networks.
 * The words say only what the page shows (price, supply and facts read from the chain), never a prediction or a call to buy.
 */
export function tokenShare(chain: ChainId, address: string, symbol: string, origin: string = TOKEN_PAGE_ORIGIN): { title: string; text: string; url: string } {
  return { title: `${symbol} on Aretia`, text: shareText(symbol, chain), url: `${origin}${walletTokenPath(chain, address)}` };
}

/** What the Share button sends. */
export function shareText(symbol: string, chain: ChainId): string {
  return `${symbol} on ${CHAINS[chain].name}: price, supply and the facts that can be read from the chain, on Aretia.`;
}
