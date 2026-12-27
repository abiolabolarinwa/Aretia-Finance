import { CHAINS, type ChainId } from '../swings/core/types.js';
import { normalizeTokenRef } from '../swings/core/token.js';

/**
 * The wallet page's hash routing, kept in a file of its own. tokenPageCore pulls in the curve, pool and launch code, which the page's first
 * screen does not need; the page only has to know which view the address points at.
 */

/** Markets with a token open: "#/swings/<chain>/<address>", so the address is in the link and the link opens the same token. */
export const marketsHash = (chain: ChainId, address: string): string => `#/swings/${chain}/${CHAINS[chain].kind === 'evm' ? address.toLowerCase() : address}`;

/**
 * The page a token was opened from, when it was not Discover (owner 2026-12-27): the token page's back arrow returns there, and from
 * Launch Box its left list shows the tokens created on Aretia. Kept for the browser tab, so a refresh of the token page keeps it.
 */
interface Origin {
  token: string;
  hash: string;
}
const ORIGIN_KEY = 'aretia:token-origin';
const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};
let origin: Origin | null = null;
let originRead = false;
function readOrigin(): Origin | null {
  if (originRead) return origin;
  originRead = true;
  try {
    const o = JSON.parse(session()?.getItem(ORIGIN_KEY) ?? 'null') as Partial<Origin> | null;
    if (o && typeof o.token === 'string' && typeof o.hash === 'string' && o.hash.startsWith('#/')) origin = { token: o.token, hash: o.hash };
  } catch {
    // Unreadable: treated as opened from Discover.
  }
  return origin;
}
function saveOrigin(o: Origin | null): void {
  origin = o;
  originRead = true;
  try {
    if (o) session()?.setItem(ORIGIN_KEY, JSON.stringify(o));
    else session()?.removeItem(ORIGIN_KEY);
  } catch {
    // Blocked storage: kept until the page is refreshed.
  }
}
export function openTokenFrom(chain: ChainId, address: string, from: string): void {
  const token = marketsHash(chain, address);
  // Discover's list, which the token page is drawn in place of, stays out of sight until the token page is up.
  if (!appHash().startsWith('#/swings/')) {
    const c = document.documentElement.classList;
    c.add('pre-token');
    setTimeout(() => c.remove('pre-token'), 8000);
  }
  saveOrigin({ token, hash: from });
  location.hash = token;
}
/** Where this token's back arrow goes, or null for Discover. */
export const tokenOrigin = (chain: ChainId, address: string): string | null => {
  const o = readOrigin();
  return o?.token === marketsHash(chain, address) ? o.hash : null;
};
export const clearTokenOrigin = (): void => {
  if (readOrigin()) saveOrigin(null);
};
/** True while the page shows a token that was opened from Launch Box. */
export const onLaunchedToken = (hash = appHash()): boolean => {
  const o = readOrigin();
  return !!o && o.token === hash && o.hash.startsWith('#/launchbox');
};

/**
 * Where the wallet page is, as the hash its router reads. A hash in the address wins ("#/send"); with none, a clean token
 * path ("/wallet/<chain>/<address>") means Markets with that token, which is the same as "#/swings/<chain>/<address>".
 */
export function routeHash(pathname: string, hash: string, search = ''): string {
  if (hash && hash !== '#') return hash;
  const m = /^\/wallet\/([a-z]+)\/([A-Za-z0-9]+)\/?$/.exec(pathname);
  if (!m) return pathHash(pathname, search) ?? hash;
  const ref = normalizeTokenRef(m[1], m[2]);
  return ref ? marketsHash(ref.chain, ref.address) : hash;
}

/**
 * Clean addresses (owner 2026-12-11): each wallet page has its own path, aretiafinance.com/discover, /perps, /pay and so on, instead
 * of /wallet#/swings. Inside, the page still routes on the old hash names; these two maps translate both ways.
 */
const PATH_OF_VIEW: Readonly<Record<string, string>> = {
  swings: 'discover',
  perps: 'perps',
  social: 'social',
  send: 'pay',
  launch: 'launch',
  launchbox: 'launchbox',
  giftcard: 'giftcard',
  favourites: 'watchlist',
  referrals: 'invite',
  activity: 'transactions',
  settings: 'settings',
  dashboard: 'portfolio',
  swap: 'swap',
  search: 'search',
};
const VIEW_OF_PATH: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(PATH_OF_VIEW).map(([v, p]) => [p, v]));

/** "/perps/BTC" -> "#/perps/BTC", "/discover" -> "#/swings", "/giftcard?gift=x" -> "#/giftcard/x"; null when the path is not one of them. */
export function pathHash(pathname: string, search = ''): string | null {
  const m = /^\/([a-z]+)(\/.*)?$/.exec(pathname.replace(/\/+$/, '') || '/');
  if (!m) return null;
  const view = VIEW_OF_PATH[m[1]!];
  if (!view) return null;
  const rest = m[2] ?? '';
  if (view === 'giftcard' && !rest) {
    const q = new URLSearchParams(search);
    const gift = q.get('gift');
    const invite = q.get('invite');
    if (gift) return `#/giftcard/${encodeURIComponent(gift)}`;
    if (invite) return `#/giftcard/invite/${encodeURIComponent(invite)}`;
  }
  return `#/${view}${rest}`;
}

/** "#/perps/BTC" -> "/perps/BTC", "#/swings" -> "/discover", "#/swings/solana/<mint>" -> "/wallet/solana/<mint>"; null for anything else. */
export function cleanPath(hash: string): string | null {
  const h = hash.replace(/^#\/?/, '');
  const [view = '', ...rest] = h.split('/');
  if (view === 'swings' && rest.length === 2 && rest[0] && rest[1]) return `/wallet/${rest[0]}/${rest[1]}`;
  const path = PATH_OF_VIEW[view];
  if (!path) return null;
  return `/${path}${rest.length ? `/${rest.join('/')}` : ''}`;
}

/** The browser tab's title for each wallet view (owner 2026-12-18: name the page, not just "Wallet"). Token pages set their own. */
const TITLE_OF_VIEW: Readonly<Record<string, string>> = {
  swings: 'Discover',
  perps: 'Perpetual Trading',
  social: 'Social',
  send: 'Pay',
  launch: 'Launch a Token',
  launchbox: 'Launch Box',
  giftcard: 'GiftCard',
  favourites: 'Watchlist',
  referrals: 'Invite Friends',
  activity: 'Transactions',
  settings: 'Settings',
  dashboard: 'Portfolio',
  swap: 'Swap',
  search: 'Search',
};

/** "Discover · Aretia Finance" for "#/swings"; null for a token ("#/swings/<chain>/<address>") or an unknown view. */
export function viewTitle(hash: string): string | null {
  const [view = '', ...rest] = hash.replace(/^#\/?/, '').split('/');
  if (view === 'swings' && rest.length >= 2 && rest[0] && rest[1]) return null;
  const name = TITLE_OF_VIEW[view];
  return name ? `${name} · Aretia Finance` : null;
}

/** Where the wallet page is, as its router's hash, whatever the address shows (a hash, a clean path or a token path). */
export const appHash = (): string => routeHash(location.pathname, location.hash, location.search);

/**
 * Keeps the address bar clean: whenever the page moves to "#/<view>" (a link, a button or code setting location.hash, or
 * history.replaceState/pushState with a hash), the address becomes the clean path. Back and forward re-run the router.
 */
export function installCleanUrls(): void {
  if (typeof history === 'undefined') return;
  const clean = (url: string | URL | null | undefined): string | URL | null | undefined => {
    if (typeof url !== 'string') return url;
    const i = url.indexOf('#/');
    if (i < 0) return url;
    const before = url.slice(0, i);
    // Only the wallet's own pages: "", "/wallet", a clean path or a token path.
    if (before && !/^\/(wallet(\/[a-z]+\/[A-Za-z0-9]+)?|[a-z]+(\/[^#]*)?)?$/.test(before)) return url;
    return cleanPath(url.slice(i)) ?? url;
  };
  const rep = history.replaceState.bind(history);
  const push = history.pushState.bind(history);
  history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => rep(data, unused, clean(url));
  history.pushState = (data: unknown, unused: string, url?: string | URL | null) => push(data, unused, clean(url));
  const retitle = (): void => {
    const t = viewTitle(appHash());
    if (t && document.title !== t) document.title = t;
  };
  const tidy = (): void => {
    retitle();
    if (!location.hash.startsWith('#/')) return;
    const p = cleanPath(location.hash);
    if (p) rep(history.state, '', `${p}${location.search}`);
  };
  // After every other listener has read the hash.
  window.addEventListener('hashchange', () => setTimeout(tidy, 0));
  // Back and forward between clean paths change no hash: tell the page's listeners the place changed.
  window.addEventListener('popstate', () => {
    if (!location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else setTimeout(retitle, 0);
  });
  setTimeout(tidy, 0);
}
