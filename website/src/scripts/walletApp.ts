import { PROFILE_EVENT, usernameOn } from '../profile/client';
import { userMark } from './walletUserMark';
import { EVM_ACCOUNT_EVENT, setEvmProvider, setEvmProviderFallback, type Eip1193Like } from './walletEvmEvent';
import { publishAssets } from './walletAssetsFeed';
import { initEmailWallet } from './walletEmail';
import { initEvmConnect } from './walletEvmConnect';
import type { initSwings } from './walletSwings';
import type { LaunchCluster } from './walletLaunchCluster';
import { isEvmNativeMint, loadEvmHoldings, type EvmHolding, type ExtraToken } from './walletEvmHoldings';
import { mountAddressBook } from './walletAddressBook';
import { browserStorage, HISTORY_SAVED_EVENT, SwapHistory } from '../swings/history.js';
import { keepBalances, keptBalances } from './walletBalanceCache';
import { forgetLook, readLook, saveLook, type LastLook } from './walletLastLook';
import { FACES } from './walletBalanceMood';
import { cachedLogo, ensureLogos } from '../swings/tokens/logos.js';
import { isOfficialDollar } from '../swings/balance/payWith.js';
import { verifiedBadge } from '../lib/verifiedBadge.js';
import { HISTORY_SYNCED_EVENT, swapTokens } from './walletSwapTokens';
import { airdropExplanation, airdropReasons, isMine, loadMine, markMine, looksLikeAirdrop } from './walletAirdrop';
import { requestSwap, swapRequestFor } from './walletHoldingActions';
import { popularList } from './walletPopular';
import { discoverEvmTokens } from './walletTokenDiscovery';
import { scanKnownTokens } from './walletHoldingsScan';
import { EvmSession, publicRead } from '../swings/chains/evmSession.js';
import { setFavouritesOwner } from '../swings/account/owner.js';
import { checkEvmRecipient, EVM_EXPLORER_TX, maxNativeSend, planEvmSend, sendEvmTransfer, waitForEvmReceipt, type EvmSendPlan } from './walletEvmSend';
import { CHAIN_IDS, CHAINS, isChainId, type ChainId } from '../swings/core/types.js';
import { initWalletLock } from './walletLock';
import { initNotifications } from './walletNotifications';
import { initWalletConnectSolana } from './solanaWc';
import { initMoreSheet } from './walletMoreSheet';
import { initLaunchSteps } from './launchSteps';
import { initInsights, openInsight } from './walletInsights';
import { initSignOutMenu, initTopBar } from './walletTopBar';
import { initTopNav } from './walletTopNav';
import { initPullRefresh, restorePullReturn } from './walletPullRefresh';
import { initPaySend } from './walletPaySend';
import { initSystemBars } from './walletSystemBars';
import { initAppPushTaps } from './walletAppPush';
import { initBackButton, initBrowserBackClosesOverlays } from './walletBack';
import { initDiscoverFooter } from './walletDiscoverFooter';
import { initShadeTaps } from './walletShade';
import { perpsAddress, perpsListed, perpsTestnet } from './walletPerpsFlag';
import { initBarHide } from './walletBarHide';
import { initSidebar as initPhoneSidebar } from './walletSidebar';
import { initBalanceMood } from './walletBalanceMood';
import { isNativeApp } from '../lib/nativeApp';
import type { initReferrals } from './walletReferrals';
import { AddressBook } from '../swings/shield/addressBook.js';
import { loadTrades, type TradeRow } from './walletTrades';
import { evmKey, evmTradeRows, swapTradeRows, positions, totals, tradeHistory, type HeldNow } from './walletTradesPnl';
import { activityFeed } from './walletActivityFeed';
import { SHOW_MARKET_EVENT, timeAgo } from './walletNotifications';
import { listSkeleton } from '../lib/loader';
import { guardRecipient } from '../swings/shield/guard';
import { sendConfirmDisabled, sendRecipientGuard } from './walletSendGuard';
import { rememberView, sidebarItemFor, viewToResume } from './walletNav';
import { checkSendInput, sendAssetLabel, explainSendError } from './walletSendInput';
import { countsTowardTotal, dexScreenerPrices, lamportsToBalance, mergeBalances, parseTokenAccountsResult, portfolioTotal, priceWithLiquidity, splitByPrice, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, type DexPricePair, type RawBalance } from './walletHoldings';
import { majorsOf } from '../swings/charts/pool.js';
import { loadWeb3, planSend, rpcCall, resolveName, sendPlanChanged, signAndSubmit, simulatePlan, waitForConfirmation, type SendPlan, type SendRequest, type Simulation } from './walletSend';
import { BASE_FEE_LAMPORTS, fromSmallestUnit, isSolanaAddress, shieldFindings, type AccountSnapshot } from './walletTools';
import { appHash, installCleanUrls, marketsHash } from './walletRoute';

/**
 * Aretia web wallet (aretiafinance.com/wallet).
 *
 * A non-custodial page: the visitor connects a wallet they already own
 * (Phantom, Solflare, Backpack, the Aretia extension, ...) through
 * `window.AretiaWallet` (assets/wallet/wallet.js, Wallet Standard). This page
 * never sees a key or a recovery phrase. It reads public data for the
 * connected address and hands trades to the Jupiter widget, which asks the
 * visitor's own wallet to sign.
 *
 * Data (the connected address goes to these, and nowhere else):
 *   - Jupiter  ultra/balances   token balances for the address
 *   - Solana RPC getTokenAccountsByOwner  every token account the address owns, read from the chain, so a token
 *                               Jupiter's list leaves out (or a Jupiter outage) does not hide a holding
 *   - Jupiter  tokens/v2/search names, icons and prices for those mints
 *   - DexScreener tokens/v1     price for mints Jupiter has no price for
 *   - Solana RPC (via /api/rpc, public fallback)  recent signatures for the Activity tab, the
 *                               account read behind Shield, and everything Send needs
 *
 * Token names, symbols and icons come from third parties and may be hostile
 * (spam tokens are common), so everything is rendered with textContent and
 * element creation, never innerHTML.
 */

let profileListen = false;
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const MAX_MINTS = 100;
/** How long Jupiter's balance list may lag behind the chain read before the page shows what the chain gave. */
const JUPITER_GRACE_MS = 2500;
/** When the chain read failed, Jupiter's list is all there is: it gets this long, with no second try, before the page gives up on it. */
const JUPITER_ALONE_MS = 8000;

interface WalletState {
  account: { address: string } | null;
  connecting: boolean;
  walletName: string | null;
  /** The wallet's own logo as a base64 data URI (checked in wallet.js). Absent on older cached copies. */
  walletIcon?: string | null;
}
interface AretiaWalletApi {
  /** Hands the wallet panel everything this page knows the wallet holds, so the panel lists it all. */
  setHoldings?(list: { symbol: string; name: string; network: string; amount: number }[] | null): void;
  getState(): WalletState;
  disconnect(): Promise<void>;
  subscribe(fn: (s: WalletState) => void): () => void;
  getWalletContextState(): unknown;
}
interface JupiterApi {
  init(options: Record<string, unknown>): void;
}
declare global {
  interface Window {
    AretiaWallet?: AretiaWalletApi;
    Jupiter?: JupiterApi;
  }
}

export interface Holding {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  amount: number;
  /** Exact balance in the smallest unit (a decimal string), when Jupiter gave it. */
  raw: string | null;
  /** Decimal places, from Jupiter's token data (9 for native SOL); null when unknown. */
  decimals: number | null;
  price: number | null;
  priceSource: 'Jupiter' | 'DexScreener' | 'GeckoTerminal' | null;
  /** Value is `amount x price`, or null without a price. */
  value: number | null;
  /** The only pool behind the price holds under $10,000, so the dollar value is only indicative. */
  thin: boolean;
  /** Why this looks like a token sent to the wallet rather than chosen (an explanation), or undefined. Such a token is kept out of the total. */
  suspect?: string;
  /** The label on a kept-aside token: sent to the wallet, a small market, or no market price. */
  suspectTag?: string;
  /** Network and address, for the Ethereum-style tokens (used by "it is mine"). */
  evm?: { chain: string; address: string };
}

// ---------------------------------------------------------------- formatting

export function formatAmount(n: number): string {
  if (n === 0) return '0';
  const digits = n >= 1000 ? 2 : n >= 1 ? 4 : 6;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export function formatUsd(n: number): string {
  // Sub-cent prices need more places than a currency format gives.
  if (n > 0 && n < 0.01) return `$${n.toPrecision(2)}`;
  return USD.format(n);
}
export function shorten(address: string, chars = 4): string {
  return address.length <= chars * 2 + 3 ? address : `${address.slice(0, chars)}…${address.slice(-chars)}`;
}
export function relativeTime(seconds: number, now = Date.now() / 1000): string {
  const d = Math.max(0, Math.round(now - seconds));
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86400)} d ago`;
}
/** Only https image URLs are ever used as an icon source. */
export function safeIcon(url: unknown): string | null {
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

// ---------------------------------------------------------------- data

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface JupBalance {
  uiAmount?: number;
  /** Exact balance in the token's smallest unit. */
  amount?: string;
}
interface JupToken {
  id: string;
  name?: string;
  symbol?: string;
  icon?: string;
  usdPrice?: number;
  decimals?: number;
  /** The money in the token's pools, in US dollars, as Jupiter reports it. */
  liquidity?: number;
}

const inBatches = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** Jupiter's list of what the address holds, one entry per mint. */
async function fetchJupiterBalances(address: string): Promise<RawBalance[]> {
  const balancesUrl = `https://lite-api.jup.ag/ultra/v1/balances/${address}`;
  let balances: Record<string, JupBalance>;
  try {
    balances = await getJson<Record<string, JupBalance>>(balancesUrl);
  } catch {
    // Jupiter's free API is occasionally slow or throttled; one more try before giving up.
    balances = await getJson<Record<string, JupBalance>>(balancesUrl);
  }
  return Object.entries(balances)
    .map(([key, b]): RawBalance => ({
      mint: key === 'SOL' ? SOL_MINT : key,
      amount: Number(b.uiAmount ?? 0),
      raw: typeof b.amount === 'string' && /^\d+$/.test(b.amount) ? b.amount : null,
      decimals: null,
    }))
    .filter((b) => Number.isFinite(b.amount) && b.amount > 0);
}

/**
 * Every token account the address owns, read from the chain under both token programs (the original SPL Token
 * program and Token-2022). This does not depend on any list, so it finds tokens Jupiter does not index. If one
 * program's read fails the other's results are still used; only if both fail is it an error.
 */
async function discoverTokensOnChain(address: string): Promise<RawBalance[]> {
  const read = (programId: string) => rpcCall<unknown>('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }]);
  const [spl, token2022] = await Promise.allSettled([read(TOKEN_PROGRAM_ID), read(TOKEN_2022_PROGRAM_ID)]);
  if (spl.status === 'rejected' && token2022.status === 'rejected') throw spl.reason;
  return [
    ...(spl.status === 'fulfilled' ? parseTokenAccountsResult(spl.value) : []),
    ...(token2022.status === 'fulfilled' ? parseTokenAccountsResult(token2022.value) : []),
  ];
}

/** Everything the connected address holds, with names, icons and a price where one exists. */
/** How often the balance is read again while the page is on screen, quietly (Solana holdings and prices). */
export const LIVE_MS = 30_000;
/** How often the other networks' holdings are read again (a heavier read). */
export const LIVE_EVM_MS = 120_000;

export async function loadHoldings(address: string, onBalances?: (rows: Holding[]) => void): Promise<Holding[]> {
  const jupiterRead = fetchJupiterBalances(address);
  const onChainRead = discoverTokensOnChain(address);
  const lamportsRead = rpcCall<{ value: number }>('getBalance', [address]);
  // Jupiter's free API is the slow one. The chain read already finds every token, so once it and the SOL balance are in,
  // Jupiter gets only a short grace period (it adds exact amounts and decimals) instead of holding the whole list back.
  // The SOL balance is on screen as soon as it is read: it does not wait for the token accounts or for Jupiter.
  let fullShown = false;
  void lamportsRead.then(
    (r) => {
      if (fullShown) return;
      const sol = lamportsToBalance(SOL_MINT, r.value);
      if (sol) onBalances?.([{ mint: SOL_MINT, symbol: 'SOL', name: 'Solana', icon: null, amount: sol.amount, raw: sol.raw, decimals: 9, price: null, priceSource: null, value: null, thin: false }]);
    },
    () => undefined,
  );
  const [onChain, lamports] = await Promise.allSettled([onChainRead, lamportsRead]);
  const jupiterOrGrace = Promise.race([jupiterRead, new Promise<never>((_, no) => setTimeout(() => no(new Error('grace')), onChain.status === 'fulfilled' ? JUPITER_GRACE_MS : JUPITER_ALONE_MS))]);
  const [jupiter] = await Promise.allSettled([jupiterOrGrace]);
  void jupiterRead.catch(() => undefined);
  // The SOL balance alone is an answer: only when the chain, Jupiter and the SOL read all fail is it an error.
  if (jupiter.status === 'rejected' && onChain.status === 'rejected' && lamports.status === 'rejected') throw jupiter.reason;
  const native = lamports.status === 'fulfilled' ? lamportsToBalance(SOL_MINT, lamports.value.value) : null;
  const merged = mergeBalances(jupiter.status === 'fulfilled' ? jupiter.value : [], [
    ...(onChain.status === 'fulfilled' ? onChain.value : []),
    ...(native ? [native] : []),
  ]);
  // The native coin first, so a wallet with a great many token accounts can never push SOL out of the lookup limit.
  const ordered = [...merged.filter((b) => b.mint === SOL_MINT), ...merged.filter((b) => b.mint !== SOL_MINT)].slice(0, MAX_MINTS);
  const entries = ordered.map((b) => [b.mint, b.amount, b.raw] as const);
  if (entries.length === 0) return [];
  const mints = entries.map(([mint]) => mint);
  const rawByMint = new Map(entries.map(([mint, , raw]) => [mint, raw] as const));
  const decimalsByMint = new Map(ordered.map((b) => [b.mint, b.decimals] as const));
  // Balances are on screen now; names, icons and prices fill in as they arrive.
  fullShown = true;
  onBalances?.(
    entries.map(([mint, amount]): Holding => {
      const native = mint === SOL_MINT;
      return { mint, symbol: native ? 'SOL' : shorten(mint), name: native ? 'Solana' : '', icon: null, amount, raw: rawByMint.get(mint) ?? null, decimals: native ? 9 : (decimalsByMint.get(mint) ?? null), price: null, priceSource: null, value: null, thin: false };
    }),
  );

  const meta = new Map<string, JupToken>();
  // Jupiter's token data (names, icons, a price) and DexScreener's prices are asked at the same time; DexScreener's answer is used only for
  // what Jupiter does not price, as before. One round trip instead of two before the total can be shown.
  const dexRead = Promise.allSettled(
    inBatches(mints, 30).map(async (batch) => ({ batch, pairs: await getJson<DexPricePair[]>(`/api/swings-market?src=pairs&chain=solana&addresses=${batch.join(',')}`) })),
  );
  try {
    for (const t of await getJson<JupToken[]>(`https://lite-api.jup.ag/tokens/v2/search?query=${mints.join(',')}`)) meta.set(t.id, t);
  } catch {
    // Names and icons are decoration; balances still show without them.
  }

  const prices = new Map<string, { price: number; source: 'Jupiter' | 'DexScreener' | 'GeckoTerminal'; thin: boolean }>();
  // Every price carries the liquidity behind it: under $1,000 there is no value at all, and a shallow or unknown pool is marked thin.
  for (const [mint, token] of meta) {
    const priced = typeof token.usdPrice === 'number' ? priceWithLiquidity(token.usdPrice, typeof token.liquidity === 'number' ? token.liquidity : null) : null;
    if (priced) prices.set(mint, { ...priced, source: 'Jupiter' });
  }
  // Both fallbacks take at most 30 mints per request. A wallet can hold more unpriced mints than that (and unpriced
  // tokens are hidden by default), so every batch is asked, not just the first.
  for (const r of await dexRead) {
    if (r.status !== 'fulfilled') continue;
    const { batch, pairs } = r.value;
    // Pools against SOL or a main stablecoin first, then depth: a pool against a made-up token cannot set the price.
    for (const [mint, p] of dexScreenerPrices(pairs, majorsOf('solana'))) if (batch.includes(mint) && !prices.has(mint)) prices.set(mint, { ...p, source: 'DexScreener' });
  }
  // A token neither Jupiter nor our index prices stays at "—" rather than a guess; no outside price service is asked.

  return entries
    .map(([mint, amount]): Holding => {
      const t = meta.get(mint);
      const p = prices.get(mint);
      const native = mint === SOL_MINT; // Jupiter names this mint "Wrapped SOL"; the balance here is the native coin
      return {
        mint,
        symbol: native ? 'SOL' : (t?.symbol ?? '').slice(0, 20) || shorten(mint),
        name: native ? 'Solana' : (t?.name ?? '').slice(0, 60),
        icon: safeIcon(t?.icon),
        amount,
        raw: rawByMint.get(mint) ?? null,
        decimals: native ? 9 : (decimalsByMint.get(mint) ?? (typeof t?.decimals === 'number' ? t.decimals : null)),
        price: p?.price ?? null,
        priceSource: p?.source ?? null,
        value: p ? amount * p.price : null,
        thin: p?.thin ?? false,
      };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.amount - a.amount);
}

export interface ActivityItem {
  signature: string;
  time: number | null;
  ok: boolean;
}

export async function loadActivity(address: string): Promise<ActivityItem[]> {
  const sigs = await rpcCall<{ signature: string; blockTime: number | null; err: unknown }[]>('getSignaturesForAddress', [address, { limit: 25 }]);
  return sigs.map((s) => ({ signature: s.signature, time: s.blockTime, ok: s.err === null }));
}

/** One `getAccountInfo` read with no data, enough to tell a wallet from a program or an unused address. */
export async function loadAccountSnapshot(address: string): Promise<AccountSnapshot> {
  const result = await rpcCall<{ value: { executable: boolean; owner: string } | null }>('getAccountInfo', [address, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
  const v = result.value;
  return v ? { exists: true, executable: v.executable, owner: v.owner } : { exists: false, executable: false, owner: null };
}

// ---------------------------------------------------------------- DOM helpers

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; attrs?: Record<string, string> } = {}, children: (Node | null)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);

/** The network a holding is on and its token address (the native coin has none). */
function whereOf(h: { mint: string; evm?: { chain: string; address: string } }): { chain: ChainId; address: string | null } {
  if (h.evm) return { chain: h.evm.chain as ChainId, address: h.evm.address };
  const m = /^([a-z]+):native$/.exec(h.mint);
  if (m) return { chain: m[1] as ChainId, address: null };
  return { chain: 'solana', address: h.mint === SOL_MINT ? null : h.mint };
}

/** A native coin's own picture: Ether for the networks that run on it, otherwise the network's logo. */
const nativePic = (chain: ChainId): string => `/assets/chains/${chain === 'base' || chain === 'robinhood' ? 'ethereum' : chain}.png`;

/** The picture for a holding: its own, the one Aretia already knows for that token, or the native coin's. */
function iconOf(h: Holding): string | null {
  if (h.icon) return h.icon;
  const w = whereOf(h);
  if (!w.address) return nativePic(w.chain);
  return cachedLogo(w.chain, w.address);
}

/** The token's picture with its network's logo in the corner, as on Discover. */
function holdingPic(h: Holding): HTMLElement {
  const w = whereOf(h);
  const wrap = el('span', { class: 'wapp-hpic' });
  wrap.append(avatar({ icon: iconOf(h), symbol: h.symbol }));
  const badge = el('img', { class: 'wapp-hpic__net', attrs: { alt: '', width: '16', height: '16', src: `/assets/chains/${w.chain}.png` } });
  wrap.append(badge);
  return wrap;
}

function avatar(h: { icon: string | null; symbol: string }): HTMLElement {
  if (h.icon) {
    const img = el('img', { class: 'wapp-avatar', attrs: { alt: '', width: '32', height: '32', loading: 'lazy', referrerpolicy: 'no-referrer' } });
    img.src = h.icon;
    img.addEventListener('error', () => img.replaceWith(el('span', { class: 'wapp-avatar', text: h.symbol.slice(0, 2).toUpperCase() })), { once: true });
    return img;
  }
  return el('span', { class: 'wapp-avatar', text: h.symbol.slice(0, 2).toUpperCase() });
}

// ---------------------------------------------------------------- app

type View = 'search' | 'dashboard' | 'send' | 'swap' | 'launch' | 'launchbox' | 'swings' | 'favourites' | 'activity' | 'referrals' | 'perps' | 'trades' | 'settings' | 'giftcard' | 'social';
const VIEWS: View[] = ['search', 'dashboard', 'send', 'swap', 'launch', 'launchbox', 'swings', 'favourites', 'activity', 'referrals', 'perps', 'trades', 'settings', 'giftcard', 'social'];
const TITLES: Record<View, string> = { search: 'Search', dashboard: 'Dashboard', send: 'Pay', swap: 'Buy / Sell', launch: 'Launch', launchbox: 'Launch Box', swings: 'Markets', favourites: 'Watchlist', activity: 'Transactions', referrals: 'Invite friends', perps: 'Perpetual Market', trades: 'Trades', settings: 'Settings', social: 'Social', giftcard: 'GiftCard' };

/**
 * The sidebar can be folded down to an icon strip. The choice is remembered on this device. The width is one
 * CSS variable on the page, so the top bar and the content move with it.
 */
function initSidebar(): void {
  const root = document.documentElement;
  const wapp = document.querySelector<HTMLElement>('[data-wapp]');
  const side = document.querySelector<HTMLElement>('.wapp__side');
  if (!wapp || !side) return;

  // The sidebar rests as an icon rail, with each icon's name shown when the pointer is on it. It stays that way until the person
  // presses the button at its top, which shows it in full (and pressing it again goes back to the icons). The choice is remembered on
  // this device. The notification list alone opens it over the page while the list is showing.
  const PIN_KEY = 'aretia.wallet.sidebarPinned';
  const pin = document.querySelector<HTMLButtonElement>('[data-side-pin]');
  const readPinned = (): boolean => {
    try {
      return localStorage.getItem(PIN_KEY) === '1';
    } catch {
      return false;
    }
  };
  let pinned = readPinned();
  side.querySelectorAll<HTMLElement>('.wapp__nav button, .wapp__lock').forEach((b) => {
    const name = b.querySelector('.wapp__label')?.textContent?.trim();
    if (name && !b.title) b.title = name;
  });
  const applyPin = (): void => {
    root.dataset.wappSidebar = pinned ? 'open' : 'collapsed';
    if (pinned) delete root.dataset.wappPeek;
    pin?.setAttribute('aria-pressed', String(pinned));
    const label = pinned ? 'Show icons only' : 'Show the full sidebar';
    pin?.setAttribute('title', label);
    pin?.setAttribute('aria-label', label);
  };
  const sync = (): void => {
    if (pinned) return void delete root.dataset.wappPeek;
    if ('wappHold' in root.dataset) root.dataset.wappPeek = '';
    else delete root.dataset.wappPeek;
  };
  window.addEventListener('aretia:sidebar-hold', sync);
  applyPin();
  pin?.addEventListener('click', () => {
    pinned = !pinned;
    try {
      localStorage.setItem(PIN_KEY, pinned ? '1' : '0');
    } catch {
      // Not remembered; the choice lasts until the page is closed.
    }
    applyPin();
    sync();
  });
  // Turn the width animation on only after the first paint, so a remembered state does not slide in on load.
  requestAnimationFrame(() => requestAnimationFrame(() => wapp.classList.add('wapp--ready')));
}

/** A module loaded on first need or when idle; `run` waits for it, `get` is null until it has arrived. */
/**
 * A part of the wallet that is downloaded when first needed. With `eager` (the default) it is also started right after the first screen is
 * drawn, so it is ready before anyone asks; without it, it waits for the first use or for `warm()` (hovering the button that leads to it).
 */
function lazyApi<A>(load: () => Promise<A>, eager = true): { get(): A | null; run<R>(fn: (api: A) => R | Promise<R>): Promise<R>; warm(): void } {
  let api: A | null = null;
  let loading: Promise<A> | null = null;
  // A failed download is not kept: the next use tries again (a reload may already be on its way, see reloadOnStaleCode).
  const ready = (): Promise<A> =>
    (loading ??= load().then(
      (a) => (api = a),
      (e: unknown) => {
        loading = null;
        throw e;
      },
    ));
  if (eager) lazyStarters.push(() => void ready().catch(() => undefined));
  return { get: () => api, run: async (fn) => fn(await ready()), warm: () => void ready().catch(() => undefined) };
}
const lazyStarters: (() => void)[] = [];
/** True on a slow mobile connection (2G/3G) or with the browser's data saver on, where code is fetched only when its page opens. */
function slowConnection(): boolean {
  const c = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || /(^|-)(2g|3g)$/.test(c.effectiveType ?? ''));
}

/**
 * A page opened before a new version went live asks for code files that no longer exist (each version names its files afresh), and the
 * part of the page that needed them stays blank. Reload once to the new version; never more than once a minute, so a real outage
 * cannot loop.
 */
export function isStaleCodeError(message: string): boolean {
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(message);
}
function reloadForNewVersion(): void {
  const KEY = 'aretia-stale-reload-at';
  {
    let last: number;
    try {
      last = Number(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      /* no storage: still reload once for this page */
    }
    location.reload();
  }
}
function reloadOnStaleCode(): void {
  const go = reloadForNewVersion;
  window.addEventListener('vite:preloadError', (e) => {
    e.preventDefault();
    go();
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason as { message?: unknown } | undefined;
    if (isStaleCodeError(String(r?.message ?? r ?? ''))) go();
  });
}

export function initWalletApp(): void {
  reloadOnStaleCode();
  const root = $<HTMLElement>('[data-wapp]');
  if (!root) return;
  let address: string | null = null;
  let walletName: string | null = null;
  let holdings: Holding[] | null = null;
  let holdingsFailed = false;
  // The Ethereum-style account (MetaMask's other account) and what it holds. Solana's `holdings` stays Solana-only: Send and the swap read it.
  let evmAccount: string | null = null;
  let evmHoldings: EvmHolding[] = [];
  /** Tokens this wallet swapped through Aretia, and those the person said are theirs: never tagged as probably sent. */
  let tradedHere = new Set<string>();
  let mineTokens = loadMine(browserStorage());
  let showSuspects = false;
  let evmToken = 0;
  const evmSession = new EvmSession();
  // Favourites belong to the connected wallet, not the computer (src/swings/account/owner.ts): watched here for every page.
  const favouritesOwnerNow = (): string | null => {
    const sol = (window as unknown as { AretiaWallet?: { getState(): { account: { address: string } | null } } }).AretiaWallet;
    return sol?.getState().account?.address ?? evmSession.account ?? null;
  };
  let favouritesSeen = false;
  setInterval(() => {
    const who = favouritesOwnerNow();
    // Signed out only counts once someone was signed in on this page (a refresh starts with nobody while the wallet comes back).
    if (who) favouritesSeen = true;
    if (who || favouritesSeen) setFavouritesOwner(who);
  }, 1000);
  // Favourites saved with the person's profile, with no extra sign-in (src/profile/favSync.ts).
  void import('../profile/favSync').then((m) => m.initFavouritesSync());
  // Perps signs with whichever Ethereum account the page has connected, the Aretia wallet's own included.
  setEvmProviderFallback(() => (evmSession.account && evmSession.provider ? (evmSession.provider as Eip1193Like) : null));
  /** The Ethereum-style wallet connected from the Connect picker (MetaMask and others), when one is; see walletEvmConnect.ts. */
  let evmWalletName: string | null = null;
  /** The Ethereum-style holdings have been read once for the current account (so an empty list means empty, not loading). */
  let evmLoaded = false;
  // ---- the balance is there at once (owner 2026-12-21)
  /** This device's localStorage, or null when it is blocked. */
  const lookStore = ((): Storage | null => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })();
  /**
   * Whose balance was on screen last time. Until that wallet has reconnected (a wallet app takes a moment to announce itself, an email
   * session longer), the page shows its kept lists. It is only for showing: nothing is signed, sent or received with these addresses.
   */
  let ghost: LastLook | null = readLook(lookStore);
  /** The figures on screen are the kept ones; the fresh ones are still being read. */
  let kept = false;
  /** The last read of the Solana holdings failed, so the kept figures stay for now. */
  let keptFailed = false;
  const GHOST_MS = 10_000;
  /** The Ethereum-style account to show: the connected one, or the one from last time while it is coming back. */
  const evmShown = (): string | null => evmAccount ?? ghost?.evm ?? null;
  let activity: ActivityItem[] | null = null;
  /** What the wallet bought and sold in those transactions, read from the chain; null while it is being read. */
  let trades: TradeRow[] | null = null;
  let amountsHidden = ((): boolean => {
    try {
      return localStorage.getItem('aretia:hideBalance') === '1';
    } catch {
      return false;
    }
  })();
  // The switch says so from the start, so a hidden balance is never drawn for a moment.
  if (amountsHidden) $('[data-hide]')?.setAttribute('aria-pressed', 'true');
  // Tokens with no price (mostly airdropped spam) are hidden from the table unless this is on. Remembered on this device.
  const UNPRICED_PREF_KEY = 'aretia.wallet.showUnpriced';
  const readShowUnpriced = (): boolean => {
    try {
      return localStorage.getItem(UNPRICED_PREF_KEY) === '1';
    } catch {
      return false; // storage can be blocked; the default is "hidden"
    }
  };
  let showUnpriced = readShowUnpriced();
  let loadToken = 0;
  // The Referrals tab is downloaded when it is first opened, not with the page.
  const referralsLoad = lazyApi<ReturnType<typeof initReferrals>>(async () => {
    const root = document.querySelector<HTMLElement>('[data-referrals]');
    if (!root) return { onShow() {} };
    return (await import('./walletReferrals')).initReferrals(root);
  });
  const referrals = { onShow: (): void => void referralsLoad.run((r) => r.onShow()) };
  // Aretia GiftCard is its own module too, downloaded only when its page is opened (or, for the home card, when the home is shown).
  const giftLoad = lazyApi<{ onShow(hash: string): void }>(async () => {
    const host = document.querySelector<HTMLElement>('[data-giftcard-root]');
    if (!host) return { onShow() {} };
    const [panel, gw] = await Promise.all([import('../giftcard/panel'), import('../giftcard/wallet')]);
    gw.usePageEvm(evmSession);
    return panel.initGiftCard(host);
  }, false);
  let giftHome: { refresh(): void } | null = null;
  // Social: live big trades and market news (walletSocial.ts), downloaded only when its page is opened.
  const socialLoad = lazyApi<{ onShow(): void }>(async () => {
    const host = document.querySelector<HTMLElement>('[data-social-root]');
    if (!host) return { onShow() {} };
    return (await import('./walletSocial')).initSocial(host);
  }, false);
  // The swap engine and the launch tools are large. They are downloaded right after the first screen is drawn (or sooner,
  // if a page needs them), so connecting and the balances never wait for them. Calls made before they arrive are queued.
  const swingsLoad = lazyApi<ReturnType<typeof initSwings>>(async () => {
    const api = (await import('./walletSwings')).initSwings({ getAddress: () => address, getWalletName: () => walletName, getEvmWalletName: () => evmWalletName, getHoldings: () => holdings, getEvmHoldings: () => evmHoldings.map((e) => ({ chain: e.chain, address: e.address, amount: e.amount })), refresh: () => refresh() });
    if (address) api.onWalletChange();
    return api;
  });
  const swings = {
    onShow: (v: 'swings' | 'swap' | 'favourites') => void swingsLoad.run((a) => a.onShow(v)),
    onPayShow: () => void swingsLoad.run((a) => a.onPayShow()),
    onActivityShow: () => void swingsLoad.run((a) => a.onActivityShow()),
    onWalletChange: () => swingsLoad.get()?.onWalletChange(),
    evmAccount: (): string | null => swingsLoad.get()?.evmAccount() ?? null,
    revokeEvm: (chain: ChainId, token: string, spender: string) => swingsLoad.run((a) => a.revokeEvm(chain, token, spender)),
  };
  const launchLoad = lazyApi<LaunchCluster>(async () => {
    const { initLaunchCluster } = await import('./walletLaunchCluster');
    const cluster = initLaunchCluster({
      getAddress: () => address,
      refreshWallet: () => void refresh(),
      getEvmAccount: () => evmSession.account ?? evmAccount,
      ensureEvmWallet: () => ensureEvmWallet(),
      evmSessionAccount: () => evmSession.account,
    });
    if (address) cluster.onWalletChange();
    return cluster;
  }, false);
  // The launch tools are the largest part of the wallet and most visitors never open them, so they are not downloaded with the first screen.
  // Pointing at (or tabbing to) either Launch entry starts the download, so by the time it is clicked it is usually there.
  for (const b of document.querySelectorAll<HTMLElement>('[data-nav="launch"], [data-nav="launchbox"]')) {
    b.addEventListener('pointerenter', () => launchLoad.warm(), { once: true });
    b.addEventListener('focus', () => launchLoad.warm(), { once: true });
    b.addEventListener('touchstart', () => launchLoad.warm(), { once: true, passive: true });
  }
  const launchTools = {
    onShowLaunch: () => void launchLoad.run((c) => c.onShowLaunch()),
    onShowLaunchBox: () => void launchLoad.run((c) => c.onShowLaunchBox()),
    onWalletChange: () => launchLoad.get()?.onWalletChange(),
  };
  // Saved and sent-to addresses, read by the recipient check on Pay.
  const shield = {
    book: (): AddressBook => new AddressBook(browserStorage(), address ?? swings.evmAccount()),
  };

  const currentView = (): View => {
    // "#/shield/<what to check>" is a shareable check: the first part names the page.
    const raw = appHash().replace(/^#\/?/, '').split('/')[0] ?? '';
    // Trade was folded into Swap, which covers more networks; old links still land somewhere useful.
    const h = (raw === 'trade' ? 'swap' : raw) as View;
    // Computers start on Discover (Markets): Home is no longer in their sidebar. Phones keep Home.
    return VIEWS.includes(h) ? h : window.matchMedia('(min-width: 721px)').matches ? 'swings' : 'dashboard';
  };

  // ---- rendering
  function renderChrome(): void {
    const view = currentView();
    rememberView(browserStorage(), view);
    // A Solana wallet or an Ethereum-style one (MetaMask) connected from the picker: either opens the wallet.
    // So does the one from last time, for the moment it takes to come back: Home stays as it was instead of going blank.
    root!.toggleAttribute('data-coming-back', !address && !evmAccount && !!ghost);
    root!.dataset.connected = address || evmAccount || ghost ? 'true' : 'false';
    // The balance's trend (walletBalanceMood.ts) keeps its history per wallet: the Solana address, or the Ethereum-style account alone.
    if (evmAccount) root!.dataset.evmAccount = evmAccount.toLowerCase();
    else delete root!.dataset.evmAccount;
    // Favourites is the Markets list filtered to the person's favourites, so it takes the Markets layout.
    root!.dataset.view = view === 'favourites' ? 'swings' : view;
    root!.dataset.page = view;
    const title = $('[data-title]');
    if (title) title.textContent = TITLES[view];
    // Only the sidebar entries show a current page; other [data-nav] buttons are plain shortcuts.
    document.querySelectorAll<HTMLElement>('.wapp__nav [data-nav]').forEach((b) => {
      if (b.dataset.nav === sidebarItemFor(view)) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    // The Swap page shows the same panel the Markets page is built on.
    const pane = view === 'swap' || view === 'favourites' ? 'swings' : view;
    document.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== pane));
    if (!profileListen) {
      profileListen = true;
      window.addEventListener(PROFILE_EVENT, () => {
        const strong = document.querySelector('[data-account] strong');
        const who = usernameOn(address) ?? usernameOn(evmAccount);
        if (strong && (address || evmAccount)) strong.textContent = who ? `@${who}` : ((address ? walletName : evmWalletName) ?? 'Wallet');
      });
    }
    const chip = $('[data-account]');
    if (chip) {
      chip.textContent = '';
      // The person's own Aretia mark (walletUserMark.ts) and their @username; the addresses are in Settings (owner, 2026-12-11).
      const who = address || evmAccount ? (usernameOn(address) ?? usernameOn(evmAccount)) : null;
      if (address || evmAccount) {
        // The colour follows the wallet (Solana first), so it is fixed from sign-up and does not change if the @username does.
        chip.append(userMark(address ?? evmAccount, 34));
        chip.append(el('div', {}, [el('strong', { text: who ? `@${who}` : ((address ? walletName : evmWalletName) ?? 'Wallet') }), el('span', { text: 'Account' })]));
      }
      const back = !address && !evmAccount && ghost ? (usernameOn(ghost.sol) ?? usernameOn(ghost.evm)) : null;
      if (!address && !evmAccount && ghost) chip.append(userMark(ghost.sol ?? ghost.evm, 34), el('div', {}, [el('strong', { text: back ? `@${back}` : 'Wallet' }), el('span', { text: 'Account' })]));
      else if (!address && !evmAccount) chip.append(el('div', {}, [el('strong', { text: 'Not connected' }), el('span', { text: 'Connect a wallet to begin' })]));
    }
    const refresh = $<HTMLElement>('[data-refresh]');
    if (refresh) refresh.hidden = !(address && (view === 'dashboard' || view === 'activity'));
    const addr = $('[data-address]');
    if (addr) addr.textContent = address ?? evmAccount ?? '';
    const scan = $<HTMLAnchorElement>('[data-solscan]');
    if (scan && address) {
      scan.href = `https://solscan.io/account/${address}`;
      scan.textContent = 'View on Solscan ↗';
    } else if (scan && evmAccount) {
      // An Ethereum-style wallet on its own: its explorer, not Solana's.
      scan.href = `https://etherscan.io/address/${evmAccount}`;
      scan.textContent = 'View on Etherscan ↗';
    }
  }

  /** Solana holdings plus the Ethereum-style account's, best value first, for the dashboard only. */
  function dashboardHoldings(): Holding[] | null {
    // With only an Ethereum-style wallet connected there are no Solana holdings: its own list stands alone once read.
    const solana = holdings ?? (!address && evmAccount && evmLoaded ? [] : null);
    if (solana === null) return null;
    const evmRows = evmHoldings.map((e): Holding => {
      const row: Holding = { mint: e.mint, symbol: e.symbol, name: e.name, icon: null, amount: e.amount, raw: null, decimals: e.decimals, price: e.price, priceSource: e.price === null ? null : 'DexScreener', value: e.value, thin: e.thin };
      if (isEvmNativeMint(e.mint)) return row;
      row.evm = { chain: e.chain, address: e.address };
      // Only tokens found from a list of names can be sent without being chosen; those swapped through Aretia, or claimed by the person, never are.
      const key = `${e.chain}:${e.address.toLowerCase()}`;
      // An official dollar coin is the money the one balance spends, deposited before anything was ever sent: always counted.
      if (e.named && !tradedHere.has(key) && !isMine(mineTokens, e.chain, e.address) && !isOfficialDollar(e.chain, e.address)) {
        const check = { chain: e.chain, address: e.address, symbol: e.symbol, name: e.name, amount: e.amount, raw: e.raw, decimals: e.decimals, thin: e.thin || e.price === null };
        if (e.sentAny === false) {
          row.suspect = `This address has never sent a transaction on ${CHAINS[e.chain as ChainId].name}, so it did not buy this token: someone else sent it here. It is not counted in your total.`;
          row.suspectTag = 'Sent to you';
        } else if (looksLikeAirdrop(check)) {
          row.suspect = airdropExplanation(airdropReasons(check));
          row.suspectTag = 'Possible airdrop';
        } else if (e.price === null) {
          row.suspect = 'No market price was found for this token, so it cannot be valued.';
          row.suspectTag = 'No market price';
        } else if (e.thin) {
          row.suspect = 'The only pool behind its price holds under $10,000, so the price is only indicative.';
          row.suspectTag = 'Small market';
        }
      }
      return row;
    });
    if (evmRows.length === 0) return solana;
    return [...solana, ...evmRows].sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.amount - a.amount);
  }
  const isNativeMint = (mint: string): boolean => mint === SOL_MINT || isEvmNativeMint(mint);

  /** Reads the Ethereum-style account's holdings. The account comes from the swap's connection, or from a wallet already allowed on this page. */
  async function loadEvm(account: string | null): Promise<void> {
    const mine = ++evmToken;
    const same = !!account && account.toLowerCase() === evmAccount?.toLowerCase() && evmLoaded && evmHoldings.length > 0;
    const changed = account?.toLowerCase() !== evmAccount?.toLowerCase();
    evmAccount = account;
    if (!account) {
      // The one from last time may still be on its way back (an email session is slower than a wallet app): its tokens stay until then.
      if (address && ghost?.evm) return;
      if (!address) {
        ghost = null;
        forgetLook(lookStore);
      }
      evmLoaded = false;
      evmHoldings = [];
      renderSendAssets();
      renderTradesPage();
      return renderDashboard();
    }
    if (changed) {
      showKeptPerps(account);
      void readPerpsValue();
    }
    // What is already on screen for this account (a quiet re-read), or the list kept on this device from last time, is shown at once;
    // the fresh list then replaces it in one go, so the total does not dip while the searches run.
    const before = same ? { rows: evmHoldings } : keptBalances<EvmHolding>(browserStorage(), 'evm', account);
    if (before && before.rows.length > 0) {
      evmHoldings = before.rows;
      evmLoaded = true;
      if (!same) {
        renderDashboard();
        renderTradesPage();
        renderSendAssets();
      }
    } else {
      // Never another account's tokens while this one's are read.
      evmLoaded = false;
      evmHoldings = [];
    }
    const steady = !!before && before.rows.length > 0;
    let drawn = steady;
    try {
      // The tokens this wallet has swapped through Aretia are looked for too, so one just bought shows here.
      const extra: ExtraToken[] = swapTokens(new SwapHistory(browserStorage()).list(account));
      tradedHere = new Set(extra.map((t) => `${t.chain}:${t.address.toLowerCase()}`));
      const evmChains = CHAIN_IDS.filter((c) => CHAINS[c].kind === 'evm');
      // The two searches for the wallet's other tokens start now and run while the first, quick read is drawn:
      // Aretia's own (the wallet checked on-chain against every token of Aretia's index) and an outside list, which covers tokens the index does not know.
      const own = scanKnownTokens(account, evmChains).catch((): ExtraToken[] => []);
      const outside = discoverEvmTokens(account, evmChains).catch((): ExtraToken[] => []);
      const draw = async (more: ExtraToken[]): Promise<boolean> => {
        const rows = await loadEvmHoldings(account, evmChains, { extra: more });
        if (mine !== evmToken) return false;
        evmHoldings = rows;
        keepBalances(browserStorage(), 'evm', account, rows);
        evmLoaded = true;
        drawn = true;
        // On its own (MetaMask without a Solana wallet) this list is the whole balance, so what is on screen is fresh now.
        if (!address && !ghost?.sol) kept = false;
        renderDashboard();
        renderTradesPage();
        renderSendAssets();
        return true;
      };
      if (steady) {
        // A list is already on screen: everything is gathered first and drawn once.
        const [owned, found] = await Promise.all([own, outside]);
        const all = new Map([...extra, ...owned, ...found].map((t) => [`${t.chain}:${t.address.toLowerCase()}`, t] as const));
        await draw([...all.values()]);
        return;
      }
      // What is already known is drawn at once; each search then fills in what it finds.
      if (!(await draw(extra))) return;
      const owned = await own;
      const known = new Set([...extra, ...owned].map((t) => `${t.chain}:${t.address.toLowerCase()}`));
      if (owned.length > 0 && !(await draw([...extra, ...owned]))) return;
      const added = (await outside).filter((t) => !known.has(`${t.chain}:${t.address.toLowerCase()}`));
      if (mine !== evmToken || added.length === 0) return;
      await draw([...extra, ...owned, ...added]);
    } catch {
      if (mine !== evmToken) return;
      // A failed second step keeps what the first one found; a failed first step shows no Ethereum-style tokens rather than another account's.
      if (!drawn) evmHoldings = [];
      evmLoaded = true;
    }
    renderDashboard();
    renderSendAssets();
  }
  // The swap page brought this wallet's saved swaps onto this device (a new browser, or after signing in): look at the tokens they name.
  // A trade just finished (any Buy box, any network): See My Trades shows it at once.
  window.addEventListener(HISTORY_SAVED_EVENT, () => renderTradesPage());
  window.addEventListener(HISTORY_SYNCED_EVENT, () => {
    if (evmAccount) void loadEvm(evmAccount);
  });
  window.addEventListener(EVM_ACCOUNT_EVENT, (e) => {
    const account = (e as CustomEvent<string | null>).detail;
    if (account !== evmAccount) void loadEvm(account);
    renderChrome();
    if (currentView() === 'referrals') referrals.onShow();
  });

  /** The side card and the count on the dashboard: wallet name, token count and the Ethereum-style account when one is connected. */
  /** USDC in this wallet on Arbitrum: where Perps withdrawals land (and where Add funds takes from), so it is shown with the rest. */
  let arbValue: number | null = null;
  function renderTopAssets(): void {
    // The wallet panel in the top bar lists every token too: the Solana ones and those on the Ethereum-style networks.
    window.AretiaWallet?.setHoldings?.(
      address && holdings
        ? [
            ...holdings.map((h) => ({ symbol: h.symbol, name: h.name, network: 'Solana', amount: h.amount })),
            ...(dashboardHoldings() ?? []).filter((h) => h.evm && !h.suspect).map((h) => ({ symbol: h.symbol, name: h.name, network: CHAINS[h.evm!.chain as ChainId].name, amount: h.amount })),
          ]
        : null,
    );
    const name = $('[data-wallet-name]');
    const count = $('[data-token-count]');
    const evmLine = $('[data-evm-line]');
    if (name) name.textContent = address ? (usernameOn(address) ? `@${usernameOn(address)}` : (walletName ?? 'Wallet')) : '—';
    const all = dashboardHoldings()?.filter((h) => !h.suspect) ?? null;
    // What is held on every network, for the swap card's "Pay with: Your balance" (src/swings/balance/payWith.ts).
    if (all) {
      const rows = all.filter((h) => (h.value ?? 0) > 0).map((h) => ({ ...whereOf(h), symbol: h.symbol, decimals: h.decimals, value: h.value ?? 0, name: h.name, icon: iconOf(h) }));
      // USDC on Arbitrum (read with the perps balance) pays for buys too (owner 2026-12-18): it was in Assets but not in the card.
      if (arbValue !== null && arbValue > 0) rows.push({ chain: 'arbitrum', address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', symbol: 'USDC', decimals: 6, value: arbValue, name: 'USD Coin', icon: null } as unknown as (typeof rows)[number]);
      (window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings = { rows };
      window.dispatchEvent(new Event('aretia:holdings'));
    }
    if (count) count.textContent = all ? `${all.length} token${all.length === 1 ? '' : 's'}` : '';
    if (evmLine) {
      evmLine.hidden = !(address && evmAccount);
      evmLine.textContent = evmAccount ? `Also reading ${shorten(evmAccount)} on the Ethereum-style networks.` : '';
    }
  }

  /** The split of the portfolio by value: one segment per top token, the rest together, with a legend beneath. */
  function renderAllocation(all: Holding[] | null, sum: number): void {
    const box = $('[data-alloc]');
    const bar = $('[data-alloc-bar]');
    const legend = $('[data-alloc-legend]');
    if (!box || !bar || !legend) return;
    bar.textContent = '';
    legend.textContent = '';
    const priced = (all ?? []).filter((h) => countsTowardTotal(h) && (h.value ?? 0) > 0);
    box.hidden = priced.length === 0 || sum <= 0;
    if (box.hidden) return;
    const shades = ['#ffffff', '#e3e3e5', '#cacacc', '#2563eb'];
    const top = priced.slice(0, shades.length);
    const rest = priced.slice(shades.length).reduce((t, h) => t + (h.value ?? 0), 0);
    const parts = top.map((h, i) => ({ label: h.symbol, value: h.value ?? 0, color: shades[i]! }));
    if (rest > 0) parts.push({ label: 'Other', value: rest, color: 'rgba(255, 255, 255, 0.4)' });
    const labels: string[] = [];
    for (const p of parts) {
      const pct = (p.value / sum) * 100;
      const seg = el('span');
      seg.style.width = `${pct}%`;
      seg.style.background = p.color;
      bar.append(seg);
      const dot = el('i');
      dot.style.background = p.color;
      legend.append(el('li', {}, [dot, el('span', { text: p.label }), el('b', { text: `${pct < 1 ? '<1' : Math.round(pct)}%` })]));
      labels.push(`${p.label} ${pct < 1 ? 'under 1' : Math.round(pct)}%`);
    }
    bar.setAttribute('aria-label', `Portfolio split: ${labels.join(', ')}`);
  }

  /** The latest few transactions, for the side card on the dashboard. */
  function renderRecent(error?: string): void {
    const list = $('[data-recent]');
    if (!list) return;
    list.textContent = '';
    if (!address) return;
    if (error) return void list.append(el('li', { class: 'wapp-sub', text: "Couldn't load activity." }));
    if (activity === null) return void list.append(el('li', { class: 'wapp-sub', text: 'Loading activity…' }));
    if (activity.length === 0) return void list.append(el('li', { class: 'wapp-sub', text: 'No transactions yet.' }));
    for (const a of activity.slice(0, 4)) {
      const link = el('a', { class: 'wapp-mono', text: shorten(a.signature, 6), attrs: { href: `https://solscan.io/tx/${a.signature}`, target: '_blank', rel: 'noopener noreferrer' } });
      list.append(el('li', {}, [el('span', { class: `wapp-dash__dot${a.ok ? '' : ' is-fail'}`, attrs: { title: a.ok ? 'Success' : 'Failed' } }), link, el('time', { text: a.time ? relativeTime(a.time) : '—' })]));
    }
  }

  /** Gain or loss since bought, after the price on a holding's row: green up, red down; nothing when it is not known. */
  const pnlTag = (pct: number | null | undefined): HTMLElement[] =>
    typeof pct === 'number' && Number.isFinite(pct) && !amountsHidden ? [el('span', { class: `wapp-hrow__pnl ${pct >= 0 ? 'is-up' : 'is-down'}`, text: ` ${pct >= 0 ? '+' : ''}${pct.toFixed(Math.abs(pct) >= 10 ? 0 : 1)}%` })] : [];
  /** True between the balances arriving and their prices arriving. */
  let pricing = false;
  /** Buy more of a holding, or sell it: the swap opens with the token already chosen on the right side. */
  function holdingActions(h: Holding): HTMLElement {
    const td = el('td', { class: 'wapp-row-actions' });
    for (const side of ['buy', 'sell'] as const) {
      const req = swapRequestFor(h, side);
      if (!req) continue;
      const b = el('button', { class: `wapp-row-btn${side === 'buy' ? ' is-buy' : ''}`, text: side === 'buy' ? 'Buy' : 'Sell', attrs: { type: 'button', 'aria-label': `${side === 'buy' ? 'Buy more' : 'Sell'} ${h.symbol}`, title: side === 'buy' ? `Buy more ${h.symbol}` : `Sell ${h.symbol}` } });
      b.addEventListener('click', () => requestSwap(req));
      td.append(b);
    }
    return td;
  }

  /** The tokens that look sent to the wallet, not chosen: behind a toggle, out of the total, with no Buy or Sell until the person says they are theirs. */
  function renderSuspects(body: HTMLElement, suspects: Holding[], mask: (t: string) => string): void {
    const n = suspects.length;
    const noun = `other token${n === 1 ? '' : 's'}`;
    const toggle = el('button', {
      class: 'wapp__btn wapp__btn--ghost wapp-unpriced-toggle',
      text: showSuspects ? `Hide ${n} ${noun}` : `Show ${n} ${noun}`,
      attrs: { type: 'button', 'aria-pressed': String(showSuspects), 'data-suspects-toggle': '' },
    });
    toggle.addEventListener('click', () => {
      showSuspects = !showSuspects;
      renderDashboard();
    });
    body.append(toggle, el('p', { class: 'wapp-sub', text: 'Tokens with no real market behind them (no price, a pool under $10,000, or sent to this wallet by someone else) are kept here and not counted in your total. If one is yours, mark it.' }));
    if (!showSuspects) return;
    const table = el('table', { class: 'wapp-table wapp-table--suspect' });
    const tbody = el('tbody');
    for (const h of suspects) {
      const mine = el('button', { class: 'wapp-row-btn', text: "It is mine", attrs: { type: 'button', 'aria-label': `${h.symbol} is mine` } });
      mine.addEventListener('click', () => {
        if (!h.evm) return;
        mineTokens = markMine(browserStorage(), h.evm.chain, h.evm.address);
        renderDashboard();
      });
      tbody.append(
        el('tr', {}, [
          el('td', {}, [el('div', { class: 'wapp-asset' }, [avatar(h), el('div', {}, [el('strong', { text: h.symbol }), el('span', { class: 'wapp-sub', text: h.name })])])]),
          el('td', { class: 'num', text: mask(formatAmount(h.amount)) }),
          el('td', {}, [el('span', { class: 'wapp-flag wapp-flag--airdrop', text: h.suspectTag ?? 'Other', attrs: { title: h.suspect ?? '' } })]),
          el('td', { class: 'wapp-row-actions' }, [mine]),
        ]),
      );
    }
    table.append(tbody);
    body.append(table);
  }

  /** Tokens whose picture was already looked up this visit (found or not), so the list does not ask again on every redraw. */
  const logoAsked = new Set<string>();
  /** A new wallet at $0: the three quickest ways to a first balance, before the list of popular coins. */
  function firstDollars(): HTMLElement {
    const box = el('section', { class: 'wapp-first', attrs: { 'aria-label': 'Add your first dollars' } });
    const choice = (title: string, sub: string, glyph: string, on: () => void): HTMLElement => {
      const b = el('button', { class: 'wapp-first__opt', attrs: { type: 'button' } });
      const ic = el('span', { class: 'wapp-first__icon', attrs: { 'aria-hidden': 'true' } });
      // Line icons, not emoji (owner 2026-12-24: no emoji in the app).
      ic.innerHTML = glyph;
      b.append(ic, el('span', { class: 'wapp-first__text' }, [el('strong', { text: title }), el('small', { text: sub })]));
      b.addEventListener('click', on);
      return b;
    };
    const deposit = (): void => $<HTMLButtonElement>('[data-dash-deposit]')?.click();
    box.append(
      el('div', { class: 'wapp-first__head' }, [el('h2', { class: 'wapp__h2', text: 'Add your first dollars' }), el('p', { class: 'wapp__fine', text: 'Your wallet is ready. Pick the quickest way in for you.' })]),
      el('div', { class: 'wapp-first__grid' }, [
        choice('Card, bank or Apple Pay', 'Turn local money into USDC', '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>', deposit),
        choice('Get paid by a friend', 'Share your @username or pay link', '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 11h6M19 8v6"/></svg>', deposit),
        choice('From an exchange', 'Coinbase, Binance, Kraken and others', '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/></svg>', deposit),
        choice('Invite a friend with a gift', 'They join, you both start with Aretia', '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="1"/><path d="M12 8v13M3 12h18"/><path d="M12 8c-2-4-6-4-6-1.5S10 8 12 8c2 0 6-1 6-1.5S14 4 12 8z"/></svg>', () => (location.hash = '#/giftcard')),
      ]),
    );
    return box;
  }
  /**
   * The perps account (Hyperliquid) belongs in the balance too: its value (margin plus open profit or loss, and any USDC in the spot
   * account) is read every 20 seconds for the connected Ethereum-style wallet and added to the total and the asset list.
   */
  let perpsValue: number | null = null;
  let perpsFor: string | null = null;
  /** The perps account as it was last time, so the total is whole from the start; read again at once. */
  function showKeptPerps(who: string | null): void {
    if (!who || perpsFor?.toLowerCase() === who.toLowerCase()) return;
    const last = keptBalances<{ value: number | null; arb: number | null }>(browserStorage(), 'perps', who)?.rows[0];
    perpsValue = last?.value ?? null;
    arbValue = last?.arb ?? null;
    perpsFor = last ? who : null;
  }
  async function readPerpsValue(): Promise<void> {
    const who = evmAccount;
    if (!who) {
      if (ghost?.evm) return;
      if (perpsValue !== null) {
        perpsValue = null;
        renderDashboard();
      }
      return;
    }
    try {
      const ask = (type: string) => fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, user: who }) }).then((r) => r.json());
      const [perp, spot] = (await Promise.all([ask('clearinghouseState'), ask('spotClearinghouseState')])) as [{ marginSummary?: { accountValue?: string } }, { balances?: { coin?: string; total?: string }[] }];
      // USDC on Arbitrum (native USDC), read from a public node: the other side of every Spot <-> Perps move.
      let arb: number | null = null;
      try {
        const r = await fetch('https://arb1.arbitrum.io/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', data: '0x70a08231' + who.slice(2).toLowerCase().padStart(64, '0') }, 'latest'] }) });
        const j = (await r.json()) as { result?: string };
        if (typeof j.result === 'string' && /^0x[0-9a-fA-F]+$/.test(j.result)) arb = Number(BigInt(j.result)) / 1e6;
      } catch {
        arb = arbValue;
      }
      const arbNext = arb !== null && arb >= 0.01 ? Math.round(arb * 100) / 100 : null;
      const v = Number(perp.marginSummary?.accountValue ?? 0) + (spot.balances ?? []).filter((b) => b.coin === 'USDC').reduce((t, b) => t + Number(b.total ?? 0), 0);
      if (who !== evmAccount || !Number.isFinite(v)) return;
      const next = v >= 0.01 ? Math.round(v * 100) / 100 : null;
      keepBalances(browserStorage(), 'perps', who, [{ value: next, arb: arbNext }]);
      if (next !== perpsValue || perpsFor !== who || arbNext !== arbValue) {
        arbValue = arbNext;
        perpsValue = next;
        perpsFor = who;
        renderDashboard();
      }
    } catch {
      // keep the last value
    }
  }
  window.setTimeout(() => void readPerpsValue(), 2500);
  window.setInterval(() => {
    if (!document.hidden) void readPerpsValue();
  }, 20_000);

  function renderDashboard(error?: string): void {
    renderTopAssets();
    const total = $('[data-total]');
    const sub = $('[data-total-sub]');
    const body = $('[data-holdings]');
    if (!total || !sub || !body) return;
    body.textContent = '';
    renderAllocation(null, 0);
    if (!address && !evmAccount && !ghost) {
      publishAssets(null);
      return;
    }
    if (error) {
      total.textContent = '—';
      sub.textContent = '';
      body.append(el('p', { class: 'wapp-error', text: `Couldn't load balances: ${error}` }));
      return;
    }
    const everything = dashboardHoldings();
    const all = everything === null ? null : everything.filter((h) => !h.suspect);
    const suspects = everything === null ? [] : everything.filter((h) => h.suspect);
    if (all === null) {
      total.textContent = '…';
      sub.textContent = 'Loading balances';
      return;
    }
    const priced = all.filter((h) => h.value !== null);
    // Thin prices are shown on their rows but not added (audit L-29): see countsTowardTotal.
    const { sum, counted, thinLeftOut } = portfolioTotal(all);
    const split = splitByPrice(all, isNativeMint, showUnpriced);
    // While prices are still coming in, every balance is listed: hiding the unpriced ones would hide them all.
    // Phones show only what matters on Home: priced tokens worth a cent or more, and the native coins whatever their amount. Spam,
    // unpriced and dust stay in the wallet and on wider screens; Discover and the send list still have everything.
    const phone = window.matchMedia('(max-width: 720px)').matches;
    const relevant = (h: Holding): boolean => isNativeMint(h.mint) || /^[a-z]+:native$/.test(h.mint) || (h.value !== null && h.value >= 0.01);
    const shown = pricing ? all : phone ? split.shown.filter(relevant) : split.shown;
    const hiddenUnpriced = pricing ? [] : split.hiddenUnpriced;
    const perpsMine = perpsFor !== null && perpsFor.toLowerCase() === evmShown()?.toLowerCase();
    const perps = perpsMine ? perpsValue : null;
    const arbUsdc = perpsMine ? arbValue : null;
    // Anything received (a token up since last seen on this device) pops up; USDC offers Move to Perps (walletDepositArrival.ts).
    // Kept figures are last time's, not a new sighting.
    if (!pricing && !kept && (address || evmAccount)) {
      const who = document.querySelector('[data-address]')?.textContent?.trim() || (evmAccount ? `evm:${evmAccount}` : '');
      const seen = all.map((h) => ({ id: h.mint, symbol: h.symbol, amount: Number(h.amount) || 0, value: h.value, icon: typeof h.icon === 'string' ? h.icon : null }));
      if (who)
        void import('./walletDepositArrival').then((m) => {
          let store: Storage | null;
          try {
            store = localStorage;
          } catch {
            store = null;
          }
          m.showArrivals(m.noteArrivals(who, seen, store));
        });
    }
    // Owner 2026-12-19: each holding in the Assets menu opens its chart and shows its gain or loss since it was bought.
    const pnlOf = new Map<string, number | null>();
    // The same figures draw the Entry line on token charts (walletTvChart.ts).
    const entries = new Map<string, { entry: number; pct: number | null }>();
    try {
      for (const p of spotPositions()) {
        if (!p.open) continue;
        pnlOf.set(p.mint, p.pnlPct ?? null);
        if (p.avgEntry !== null && p.avgEntry > 0) entries.set(p.mint, { entry: p.avgEntry, pct: p.price !== null ? ((p.price - p.avgEntry) / p.avgEntry) * 100 : null });
      }
    } catch {
      // no figures: the menu shows no % and charts no entry line
    }
    (window as unknown as { AretiaEntries?: unknown }).AretiaEntries = entries;
    window.dispatchEvent(new Event('aretia:entries'));
    const lineOf = (h: (typeof all)[number]): { href?: string; pnlPct?: number | null } => {
      const w = whereOf(h);
      const key = h.evm ? (h.mint.endsWith(':native') ? h.mint : evmKey(h.evm.chain, h.evm.address)) : h.mint;
      const address = w.address ?? (w.chain === 'solana' ? SOL_MINT : null);
      return { ...(address ? { href: marketsHash(w.chain, address) } : {}), pnlPct: pnlOf.get(key) ?? null };
    };
    publishAssets([
      ...(perps ? [{ symbol: 'USDC', name: 'Perps account', amount: formatAmount(perps), value: perps, icon: null, where: 'Perps', href: '#/perps/account' }] : []),
      ...(arbUsdc ? [{ symbol: 'USDC', name: 'USD Coin', amount: formatAmount(arbUsdc), value: arbUsdc, icon: null, where: 'Arbitrum' }] : []),
      ...all.map((h) => ({ symbol: h.symbol, name: h.name || h.symbol, amount: formatAmount(h.amount), value: countsTowardTotal(h) ? h.value : null, icon: typeof h.icon === 'string' ? h.icon : null, where: h.evm ? (CHAINS as Record<string, { name: string }>)[h.evm.chain]?.name ?? h.evm.chain : 'Solana', ...lineOf(h) })),
    ]);
    // How many tokens the toggle governs: those with no price, other than the native coin.
    const unpricedCount = priced.length > 0 ? all.filter((h) => h.value === null && !isNativeMint(h.mint)).length : 0;
    const worth = formatUsd((counted > 0 ? sum : 0) + (perps ?? 0) + (arbUsdc ?? 0));
    if (kept) root!.dataset.balanceKept = '';
    else delete root!.dataset.balanceKept;
    total.textContent = pricing ? '…' : amountsHidden ? '••••' : worth;
    if (!pricing && !kept && (address || evmAccount)) saveLook(lookStore, { sol: address ?? ghost?.sol ?? null, evm: evmShown(), total: worth });
    renderAllocation(pricing ? null : all, sum);
    sub.textContent = pricing ? `${all.length} token${all.length === 1 ? '' : 's'}; loading prices` : keptFailed ? 'Could not update just now: this is your last balance.' : all.length === 0 ? 'Add money to start, or pick a token below.' : ((): string => {
            // Plain words: only say something when part of the wallet is left out of the total.
            const left = all.length - priced.length + thinLeftOut;
            return left > 0 ? `${left} small or unpriced token${left === 1 ? '' : 's'} not counted` : '';
          })();
    // The perps account is money too: it is listed with the tokens, opening Perps' account page.
    if (perps) {
      const row = el('a', { class: 'wapp-perps-row', attrs: { href: '#/perps/account' } });
      const pic = el('span', { class: 'wapp-perps-row__pic', attrs: { 'aria-hidden': 'true' } });
      pic.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7.5 8.5c-2 0-3.5 1.6-3.5 3.5s1.5 3.5 3.5 3.5c3.5 0 5.5-7 9-7 2 0 3.5 1.6 3.5 3.5s-1.5 3.5-3.5 3.5c-3.5 0-5.5-7-9-7z"/></svg>';
      row.append(pic, el('span', { class: 'wapp-perps-row__text' }, [el('strong', { text: 'Perps account' }), el('small', { text: 'USDC on Hyperliquid' })]), el('span', { class: 'wapp-perps-row__num' }, [el('strong', { text: amountsHidden ? '••••' : formatUsd(perps) }), el('small', { text: `${formatAmount(perps)} USDC` })]));
      body.append(row);
    }
    // USDC on Arbitrum: where "Move all to Spot" lands. Listed so withdrawn money never looks gone; a tap opens Perps to move it back.
    if (arbUsdc) {
      const row = el('a', { class: 'wapp-perps-row', attrs: { href: '#/perps/account' } });
      const pic = el('span', { class: 'wapp-perps-row__pic', attrs: { 'aria-hidden': 'true' } });
      pic.textContent = '$';
      row.append(pic, el('span', { class: 'wapp-perps-row__text' }, [el('strong', { text: 'USDC' }), el('small', { text: 'On Arbitrum · Spot' })]), el('span', { class: 'wapp-perps-row__num' }, [el('strong', { text: amountsHidden ? '••••' : formatUsd(arbUsdc) }), el('small', { text: `${formatAmount(arbUsdc)} USDC` })]));
      body.append(row);
    }
    // Nothing in the wallet itself: the best-known coins to buy, under the perps account when there is one.
    if (all.length === 0) body.append(...(perps || arbUsdc ? [] : [firstDollars()]), popularList());
    if (all.length === 0 && suspects.length === 0) return;

    const mask = (t: string) => (amountsHidden ? '••••' : t);
    const table = el('table', { class: 'wapp-table' });
    table.append(
      el('thead', {}, [el('tr', {}, [...['Asset', 'Balance', 'Price', 'Value', 'Weight'].map((t, i) => el('th', { text: t, class: i > 0 && i < 4 ? 'num' : '' })), el('th', { class: 'wapp-row-actions-head', attrs: { 'aria-label': 'Buy or sell' } })])]),
    );
    const tbody = el('tbody');
    for (const h of shown) {
      const weight = countsTowardTotal(h) && sum > 0 ? (h.value! / sum) * 100 : null;
      const bar = el('span', { class: 'wapp-bar' }, [el('span')]);
      (bar.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(100, weight ?? 0))}%`;
      const priceCell = el('td', { class: 'num' });
      priceCell.append(h.price === null ? '—' : formatUsd(h.price));
      if (h.priceSource) priceCell.title = h.thin ? `Price from a public market feed; the pool behind it is thin, so this is only indicative` : 'Price from a public market feed';
      if (h.thin) priceCell.append(el('span', { class: 'wapp-flag', text: ' thin' }));
      // As in the Assets menu on computers (owner 2026-12-19): a tap on a holding opens its chart. Buy and Sell keep their own job.
      const go = lineOf(h).href;
      tbody.append(
        el('tr', go ? { class: 'is-link' } : {}, [
          el('td', {}, [
            el('div', { class: 'wapp-asset wapp-hrow' }, [
              holdingPic(h),
              el('div', { class: 'wapp-hrow__text' }, [
                el('span', { class: 'wapp-hrow__name' }, [el('strong', { text: h.name || h.symbol }), ...(() => { const w = whereOf(h); const b = w.address ? verifiedBadge(w.chain, w.address, { plain: true }) : null; return b ? [b] : []; })()]),
                el('span', { class: 'wapp-sub wapp-hrow__px' }, [document.createTextNode(h.price === null ? 'No price' : formatUsd(h.price)), ...pnlTag(lineOf(h).pnlPct)]),
              ]),
            ]),
          ]),
          el('td', { class: 'num', text: mask(`${formatAmount(h.amount)} ${h.symbol}`) }),
          priceCell,
          el('td', { class: 'num', text: h.value === null ? '—' : mask(formatUsd(h.value)) }),
          el('td', {}, [weight === null ? el('span', { text: '—' }) : el('span', { class: 'wapp-weight' }, [bar, el('span', { text: `${weight < 1 ? '<1' : Math.round(weight)}%` })])]),
          holdingActions(h),
        ]),
      );
      if (go) tbody.lastElementChild?.addEventListener('click', (e) => {
        if (!(e.target as Element).closest('button, a')) location.hash = go;
      });
    }
    table.append(tbody);
    if (all.length > 0) body.append(table);
    const missing = new Map<ChainId, string[]>();
    for (const h of shown) {
      const w = whereOf(h);
      if (!h.icon && w.address && !cachedLogo(w.chain, w.address) && !logoAsked.has(`${w.chain}:${w.address}`)) {
        logoAsked.add(`${w.chain}:${w.address}`);
        missing.set(w.chain, [...(missing.get(w.chain) ?? []), w.address]);
      }
    }
    if (missing.size > 0) void Promise.all([...missing].map(([c, a]) => ensureLogos(c, a).catch(() => false))).then((r) => { if (r.some(Boolean)) renderDashboard(); });

    if (suspects.length > 0 && !pricing && !phone) renderSuspects(body, suspects, mask);

    if (unpricedCount > 0) {
      const noun = `unpriced token${unpricedCount === 1 ? '' : 's'}`;
      const toggle = el('button', {
        class: 'wapp__btn wapp__btn--ghost wapp-unpriced-toggle',
        text: showUnpriced ? `Hide ${unpricedCount} ${noun}` : `Show ${hiddenUnpriced.length} ${noun}`,
        attrs: { type: 'button', 'aria-pressed': String(showUnpriced), 'data-unpriced-toggle': '' },
      });
      toggle.addEventListener('click', () => {
        showUnpriced = !showUnpriced;
        try {
          localStorage.setItem(UNPRICED_PREF_KEY, showUnpriced ? '1' : '0');
        } catch {
          // Not remembered; the choice still applies until the page is closed.
        }
        renderDashboard();
      });
      body.append(toggle, el('p', { class: 'wapp-sub wapp-unpriced-note', text: 'Tokens with no market price are often airdropped spam, so they are hidden by default. They are still in your wallet.' }));
    }
  }

  /** Each token bought, what it is worth now and the profit or loss (walletTradesPnl.ts): the Trades page, and the Assets menu's %. */
  function spotPositions(): ReturnType<typeof positions> {
    const { rows, held } = spotRows();
    return positions(rows, held);
  }

  /** Every Spot buy and sell this person made, and what they hold now. */
  function spotRows(): { rows: TradeRow[]; held: Map<string, HeldNow> } {
    const held = new Map<string, HeldNow>();
    for (const h of holdings ?? []) held.set(h.mint, { amount: h.amount, price: h.price, icon: h.icon, symbol: h.symbol, name: h.name });
    for (const e of evmHoldings) held.set(e.mint.endsWith(':native') ? e.mint : evmKey(e.chain, e.address), { amount: e.amount, price: e.price, icon: null, symbol: e.symbol, name: e.name });
    // BNB, Ethereum and Polygon: the swaps made through Aretia (free nodes cannot give a wallet's full history on these chains).
    // Every Ethereum-style account this person trades with: the one connected here, the swap panel's (an email or Google wallet's own account,
    // which the one-balance Buy box saves its trades under), and the page's resumed one. Each trade once (owner 2026-12-22: Spot buys were missing).
    const history = new SwapHistory(browserStorage());
    const evmAccounts = [...new Set([evmAccount, swings.evmAccount(), evmSession.account].filter((a): a is string => !!a).map((a) => a.toLowerCase()))];
    const evmSeen = new Set<string>();
    const evmRows = evmTradeRows(evmAccounts.flatMap((a) => history.list(a)).filter((i) => !evmSeen.has(i.id) && !!evmSeen.add(i.id)));
    const parsed = address ? (trades ?? []) : [];
    // Solana swaps made through Aretia that the read of the chain missed (an older swap, or a transaction the node could not read).
    const seen = new Set(parsed.map((r) => r.signature));
    const solRows = address ? [...parsed, ...swapTradeRows(history.list(address).filter((s) => s.chain === 'solana'), seen)] : [];
    return { rows: [...solRows, ...evmRows], held };
  }

  /** The Trades page: each token bought, what it is worth now and the profit or loss (walletTradesPnl.ts). */
  function renderTradesPage(): void {
    const body = $('[data-trades]');
    if (!body) return;
    body.textContent = '';
    if (!address && !evmAccount) return void body.append(el('p', { class: 'wapp-sub', text: 'Connect a wallet to see your trades.' }));
    // Trades made through Aretia show at once; the read of the Solana chain (a few seconds) adds the rest when it is in.
    const { rows: allRows, held: heldNow } = spotRows();
    const reading = !!address && trades === null;
    if (reading && allRows.length === 0) return void body.append(listSkeleton(6, 'Reading what you bought and sold…'));
    const list = positions(allRows, heldNow);
    body.append(el('h2', { class: 'wapp__h2', text: 'Spot' }));
    if (list.length === 0) return void body.append(el('p', { class: 'wapp-sub', text: 'No spot buys or sells found for this wallet yet.' }));
    const sign = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '');
    const tone = (n: number | null): string => (n == null || n === 0 ? '' : n > 0 ? 'is-up' : 'is-down');
    const t = totals(list);
    if (t.cost > 0) {
      const pct = (t.pnl / t.cost) * 100;
      body.append(el('div', { class: 'wapp-tr__sum' }, [
        el('span', { class: 'wapp-sub', text: 'Total profit / loss' }),
        el('strong', { class: `wapp-tr__pnl ${tone(t.pnl)}`, text: `${sign(t.pnl)}${formatUsd(Math.abs(t.pnl))} (${sign(pct)}${Math.abs(pct).toFixed(2)}%)` }),
      ]));
    }
    for (const [label, part] of [['Open', list.filter((p) => p.open)], ['Closed', list.filter((p) => !p.open)]] as const) {
      if (part.length === 0) continue;
      body.append(el('h3', { class: 'wapp-tr__h', text: label }));
      const ul = el('ul', { class: 'wapp-tr__list' });
      for (const p of part) {
        const icon = p.icon ? el('img', { class: 'wapp-tr__icon', attrs: { src: p.icon, alt: '', width: '40', height: '40', loading: 'lazy', referrerpolicy: 'no-referrer' } }) : el('span', { class: 'wapp-tr__icon', text: p.symbol.charAt(0) });
        const left = el('div', { class: 'wapp-tr__l' }, [
          el('strong', { text: p.symbol }),
          el('span', { class: 'wapp-sub', text: p.open ? `${formatAmount(p.amount)} ${p.symbol}${p.price != null ? ` · ${formatUsd(p.price)}` : ''}` : `Cost ${formatUsd(p.cost)} · sold ${formatUsd(p.sold)}` }),
        ]);
        const right = el('div', { class: 'wapp-tr__r' }, [
          el('strong', { text: p.valueNow != null ? formatUsd(p.valueNow) : '—' }),
          el('span', { class: `wapp-tr__pnl ${tone(p.pnl)}`, text: p.pnl != null && p.pnlPct != null ? `${sign(p.pnl)}${formatUsd(Math.abs(p.pnl))} (${sign(p.pnlPct)}${Math.abs(p.pnlPct).toFixed(2)}%)` : 'No dollar price' }),
        ]);
        const li = el('li', {}, [el('button', { class: 'wapp-tr__row', attrs: { type: 'button' } }, [icon, left, right])]);
        const share = el('button', { class: 'wapp-tr__share', attrs: { type: 'button', 'aria-label': `Share your ${p.symbol} trade`, title: 'Share as a picture' } });
        share.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>';
        share.addEventListener('click', () => void import('./walletShareCard').then((m) => m.openShareCard(p)));
        li.append(share);
        const [ch, ad] = p.mint.includes(':') ? p.mint.split(':') : ['solana', p.mint];
        if (ad !== 'native') li.querySelector('button')!.addEventListener('click', () => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: ch, address: ad, symbol: p.symbol, name: p.name, icon: p.icon, page: 'swings' } })));
        ul.append(li);
      }
      body.append(ul);
    }
    // Each buy and sell: how much, what it cost or fetched, and for a buy what it is worth now (owner 2026-12-23).
    const hist = tradeHistory(allRows, heldNow);
    if (hist.length > 0) {
      body.append(el('h3', { class: 'wapp-tr__h', text: 'History' }));
      const ul = el('ul', { class: 'wapp-tr__list' });
      for (const i of hist) {
        const when = i.time != null ? timeAgo(i.time * 1000) : '';
        const left = el('div', { class: 'wapp-tr__l' }, [
          el('strong', { text: `${i.kind === 'bought' ? 'Bought' : 'Sold'} ${formatAmount(i.amount)} ${i.symbol}` }),
          el('span', { class: 'wapp-sub', text: [i.valueUsd != null ? `${i.kind === 'bought' ? 'Paid' : 'Got'} ${formatUsd(i.valueUsd)}` : '', when].filter(Boolean).join(' · ') }),
        ]);
        const right = el('div', { class: 'wapp-tr__r' }, [
          el('strong', { text: i.valueNow != null ? formatUsd(i.valueNow) : i.valueUsd != null ? formatUsd(i.valueUsd) : '—' }),
          el('span', { class: `wapp-tr__pnl ${tone(i.change)}`, text: i.change != null && i.changePct != null ? `${sign(i.change)}${formatUsd(Math.abs(i.change))} (${sign(i.changePct)}${Math.abs(i.changePct).toFixed(2)}%)` : i.kind === 'sold' ? 'Sold' : '' }),
        ]);
        const [ch, ad] = i.mint.includes(':') ? i.mint.split(':') : ['solana', i.mint];
        const b = el('button', { class: 'wapp-tr__row', attrs: { type: 'button' } }, [el('span', { class: 'wapp-tr__icon', text: i.kind === 'bought' ? '↓' : '↑' }), left, right]);
        if (ad !== 'native') b.addEventListener('click', () => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: ch, address: ad, symbol: i.symbol, name: i.symbol, icon: null, page: 'swings' } })));
        ul.append(el('li', {}, [b]));
      }
      body.append(ul);
    }
    if (reading) body.append(el('p', { class: 'wapp-sub', text: 'Still reading older Solana trades…' }));
    body.append(el('p', { class: 'wapp-sub wapp-tr__how', text: `Solana: from this wallet's recent transactions. BNB, Ethereum and Polygon: from swaps made through Aretia (on this device, or saved to your account). Profit = value now + what you sold for − what you paid. A swap between two non-dollar tokens has no dollar figure and is left out.` }));
  }

  function renderActivity(error?: string): void {
    renderRecent(error);
    renderTradesPage();
    const body = $('[data-activity]');
    if (!body) return;
    body.textContent = '';
    if (!address) return;
    if (error) return void body.append(el('p', { class: 'wapp-error', text: `Couldn't load activity: ${error}` }));
    if (activity === null) return void body.append(el('p', { class: 'wapp-sub', text: 'Loading activity…' }));
    if (activity.length === 0) return void body.append(el('p', { class: 'wapp-sub', text: 'No transactions found for this address.' }));
    if (trades) return void renderTrades(body, trades);
    body.append(listSkeleton(6, 'Reading what was bought and sold…'));
  }


  /** Buys, sells and transfers as a feed: filters, days, one plain row each; a row about a token opens its chart. */
  function renderTrades(body: HTMLElement, rows: TradeRow[]): void {
    body.append(
      activityFeed(rows, {
        formatAmount,
        formatUsd,
        explorerUrl: (sig) => `https://solscan.io/tx/${sig}`,
        openToken: (mint, symbol) => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: 'solana', address: mint, symbol, name: symbol, icon: null, page: 'swings' } })),
      }),
    );
    const unread = rows.some((t) => t.ok && !t.read);
    const how = el('details', { class: 'wapp-af__how' });
    how.append(
      el('summary', { text: 'How this is worked out' }),
      el('p', {
        class: 'wapp-sub',
        text: `Read from this wallet's own transactions on Solana (the latest ${rows.length}). The price is what this wallet got for each token in that trade. A dollar value is the stablecoin amount, or for SOL its price that hour from GeckoTerminal; between two other tokens only the amounts are shown. SOL amounts leave out the network fee and the small deposit for opening a token account.${unread ? ' Some transactions could not be read from the node just now; Refresh tries again.' : ''}`,
      }),
    );
    body.append(how);
  }

  // ---- loading
  async function refresh(): Promise<void> {
    const mine = ++loadToken;
    // The list seen last time on this device is on screen at once, total included, while the fresh one is read; it is replaced as a whole
    // when the fresh list is priced, so the total does not drop and climb back on the way.
    const last = address ? keptBalances<Holding>(browserStorage(), 'sol', address) : null;
    holdings = last?.rows ?? null;
    // A list kept without a single price has no total to show yet.
    pricing = !!last && last.rows.length > 0 && !last.rows.some((h) => h.value !== null);
    kept = !!last;
    keptFailed = false;
    holdingsFailed = false;
    activity = null;
    trades = null;
    renderDashboard();
    renderActivity();
    renderSendAssets();
    if (!address) return;
    const a = address;
    void (evmAccount
      ? loadEvm(evmAccount)
      : evmSession
          .resume(walletName)
          .then((acc) => {
            // A wallet resumed here is the one Perps signs with, until another part of the page connects one.
            if (acc && evmSession.provider) setEvmProvider(evmSession.provider as Eip1193Like);
            return loadEvm(acc);
          })
          .catch(() => undefined));
    // The balance does not wait for the activity list: each is drawn as soon as it is in.
    const actRead = loadActivity(a);
    const h = await loadHoldings(a, (rows) => {
      // Balances first, so the list is usable while prices are still being fetched.
      if (mine !== loadToken || last) return;
      // The first list may be the SOL balance alone; the full one replaces it.
      if (holdings && rows.length < holdings.length) return;
      holdings = rows;
      pricing = true;
      renderDashboard();
      renderSendAssets();
    }).then(
      (v) => ({ status: 'fulfilled' as const, value: v }),
      (e: unknown) => ({ status: 'rejected' as const, reason: e }),
    );
    if (mine !== loadToken) return; // the wallet changed while this was loading
    pricing = false;
    kept = false;
    if (h.status === 'fulfilled') {
      holdings = h.value;
      keepBalances(browserStorage(), 'sol', a, h.value);
      renderDashboard();
    } else if (last) {
      // The fresh read failed: the kept list stays, and the page says so.
      kept = true;
      keptFailed = true;
      renderDashboard();
    } else {
      holdingsFailed = true;
      renderDashboard(h.reason instanceof Error ? h.reason.message : 'unknown error');
    }
    renderSendAssets();
    const [act] = await Promise.allSettled([actRead]);
    if (mine !== loadToken) return;
    if (act.status === 'fulfilled') {
      activity = act.value;
      renderActivity();
      // The trades are read after the list is on screen: it can take a few seconds, and the list is useful meanwhile.
      void loadTrades(a, act.value).then(
        (rows) => {
          if (mine !== loadToken) return;
          trades = rows;
          renderActivity();
        },
        () => {
          // A failed read must not leave Trades on "Reading…" for ever.
          if (mine !== loadToken) return;
          trades = [];
          renderActivity();
        },
      );
    } else {
      trades = [];
      renderActivity(act.reason instanceof Error ? act.reason.message : 'unknown error');
    }
  }

  // ---- send tab
  let sendBusy = false;
  const sendEls = () => ({
    asset: $<HTMLSelectElement>('[data-send-asset]'),
    to: $<HTMLInputElement>('[data-send-to]'),
    amount: $<HTMLInputElement>('[data-send-amount]'),
    out: $<HTMLElement>('[data-send-review]'),
  });
  const selectedHolding = (): Holding | undefined => {
    const { asset } = sendEls();
    return asset && holdings ? holdings.find((h) => h.mint === asset.value) : undefined;
  };

  // Sending from an Ethereum-style account. The network box exists only on builds with PUBLIC_PAY_EVM_SEND=1.
  const sendChain = (): ChainId => {
    const v = $<HTMLSelectElement>('[data-send-network]')?.value;
    return isChainId(v) ? v : 'solana';
  };
  const isEvmSend = (): boolean => sendChain() !== 'solana';
  const selectedEvmHolding = (): EvmHolding | undefined => {
    const { asset } = sendEls();
    return evmHoldings.find((e) => e.mint === asset?.value && e.chain === sendChain());
  };
  $('[data-send-network]')?.addEventListener('change', () => {
    sendEls().out?.replaceChildren();
    renderSendAssets();
  });
  // Saved recipients, kept in this browser only; choosing one fills the recipient box and nothing else.
  mountAddressBook(browserStorage());
  // Phones: the coin sheet, dollar value, quick shares, recipient chips and checks on top of this form (walletPaySend.ts).
  initPaySend(browserStorage());
  // Everyone is asked for an @username once connected, and Pay accepts @username as a recipient (src/profile/onboard.ts).
  // The username step needs a way to sign with the connected wallet from the very first page, not only once Markets has loaded (whose
  // own signer replaces this one when it loads): first-time users landing on Home are asked for their username straight away.
  void import('../profile/onboard').then((m) => {
    m.registerProfileSigner(() => {
      const sol = (window as unknown as { AretiaWallet?: { getState(): { account: { address: string } | null }; getWalletContextState(): { signMessage?: (m: Uint8Array) => Promise<unknown> } } }).AretiaWallet;
      const solAddr = sol?.getState().account?.address;
      const signMessage = sol?.getWalletContextState().signMessage;
      if (solAddr && signMessage) {
        return {
          family: 'solana' as const,
          address: solAddr,
          sign: async (msg: string) => {
            const r = await signMessage(new TextEncoder().encode(msg));
            const pick = (v: unknown): Uint8Array | null => (v instanceof Uint8Array ? v : Array.isArray(v) ? pick(v[0]) : v && typeof v === 'object' && 'signature' in v ? pick((v as { signature: unknown }).signature) : typeof v === 'string' ? Uint8Array.from(atob(v), (c) => c.charCodeAt(0)) : null);
            const bytes = pick(r);
            if (!bytes) throw new Error('The wallet did not return a signature.');
            let bin = '';
            for (const b of bytes) bin += String.fromCharCode(b);
            return btoa(bin);
          },
        };
      }
      const account = evmSession.account;
      const adapter = evmSession.adapter;
      if (account && adapter) {
        const hex = (t: string): string => '0x' + [...new TextEncoder().encode(t)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return { family: 'evm' as const, address: account, sign: (msg: string) => adapter.signMessage(hex(msg), account) };
      }
      return null;
    });
    m.initOnboarding();
  });

  /** The wallet that signs for the Ethereum-style account: the one already allowed on this page, or the sidebar's wallet asked now. */
  async function ensureEvmWallet(): Promise<NonNullable<EvmSession['adapter']>> {
    if (!evmSession.adapter) {
      await evmSession.resume(walletName);
      if (!evmSession.adapter) {
        const found = await evmSession.discover();
        const want = (walletName ?? '').trim().toLowerCase();
        const w = found.find((x) => x.info.name.toLowerCase() === want) ?? (found.length === 1 ? found[0] : undefined);
        if (!w) throw new Error('No Ethereum-style wallet was found in this browser. Connect one in Swap first.');
        await evmSession.connect(w.info.uuid);
      }
    }
    const adapter = evmSession.adapter;
    if (!adapter) throw new Error('Your Ethereum-style wallet is not connected.');
    return adapter;
  }

  async function onEvmSendSubmit(): Promise<void> {
    const { to, amount, out } = sendEls();
    if (!out || !to || !amount) return;
    out.textContent = '';
    const h = selectedEvmHolding();
    if (!evmAccount || !h) return void out.append(el('p', { class: 'wapp-error', text: 'Connect your Ethereum-style wallet in Swap, then choose an asset.' }));
    const recipient = checkEvmRecipient(to.value, evmAccount);
    if (recipient.problem !== null) return void out.append(el('p', { class: 'wapp-error', text: recipient.problem }));
    if (!amount.value.trim()) return void out.append(el('p', { class: 'wapp-error', text: 'Enter an amount.' }));
    out.append(el('p', { class: 'wapp-sub', text: 'Checking the transfer…' }));
    try {
      const plan = await planEvmSend({ chain: h.chain, from: evmAccount, to: recipient.address, token: h.mint.endsWith(':native') ? null : h.address, symbol: h.symbol, decimals: h.decimals, amountText: amount.value }, publicRead(h.chain));
      renderEvmReview(plan);
    } catch (e) {
      out.textContent = '';
      out.append(el('p', { class: 'wapp-error', text: friendlyError(e) }));
    }
  }

  function renderEvmReview(plan: EvmSendPlan): void {
    const { out } = sendEls();
    if (!out) return;
    out.textContent = '';
    const req = plan.request;
    const net = CHAINS[req.chain];
    const card = el('div', { class: 'wapp__result' });
    out.append(card);
    const rows: [string, Node | string][] = [
      ['You send', `${req.amountText.trim()} ${req.symbol}`],
      ['To', el('code', { class: 'wapp-mono', text: req.to })],
      ['Network', net.name],
      ['Network fee', plan.feeWei === null ? 'could not be estimated' : `up to about ${fromSmallestUnit(plan.feeWei, 18)} ${net.nativeSymbol}`],
    ];
    card.append(el('strong', { text: 'Review before you sign' }), rowsList(rows));
    if (plan.recipientIsContract) card.append(banner('warn', 'This address is a smart contract, not a normal wallet. Funds sent to a contract that does not expect them can be lost. Send only if you know what it does.'));
    // Shield's guard, as on Solana Send: is it an address you know, a copy-cat of one, or a first time.
    const guard = plan.blockers.length === 0 ? sendRecipientGuard(req.to, shield.book().list(), evmAccount) : null;
    if (guard) for (const f of guard.findings) card.append(banner(f.severity === 'bad' ? 'warn' : f.severity === 'ok' ? 'ok' : 'info', f.severity === 'ok' || f.severity === 'info' ? f.title : `${f.title} ${f.detail}`));
    for (const b of plan.blockers) card.append(banner('warn', b));
    const canGo = plan.blockers.length === 0 && plan.tx !== null;
    const ack = el('input', { attrs: { type: 'checkbox', id: 'send-ack' } });
    if (canGo && plan.needsAck) card.append(el('label', { class: 'wapp__check', attrs: { for: 'send-ack' } }, [ack, el('span', { text: 'I know this address is a contract and I want to send to it anyway.' })]));
    const guardAck = el('input', { attrs: { type: 'checkbox', id: 'send-guard-ack' } });
    if (canGo && guard?.needsAck) card.append(el('label', { class: 'wapp__check', attrs: { for: 'send-guard-ack' } }, [guardAck, el('span', { text: 'I compared every character of this address with the one I meant to use, and it is the same.' })]));
    const status = el('div', { attrs: { 'aria-live': 'polite' } });
    const actions = el('div', { class: 'wapp__row-actions' });
    const confirm = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Confirm in my wallet', attrs: { type: 'button' } });
    const cancel = el('button', { class: 'wapp__btn wapp__btn--ghost', text: canGo ? 'Cancel' : 'Back', attrs: { type: 'button' } });
    const sync = () => (confirm.disabled = sendConfirmDisabled({ canGo, busy: sendBusy, needsAck: plan.needsAck, ack: ack.checked, guard, guardAck: guardAck.checked }));
    sync();
    ack.addEventListener('change', sync);
    guardAck.addEventListener('change', sync);
    cancel.addEventListener('click', () => (out.textContent = ''));
    confirm.addEventListener('click', async () => {
      if (sendBusy) return;
      sendBusy = true;
      sync();
      status.textContent = '';
      status.append(banner('info', 'Waiting for your wallet to approve…'));
      try {
        if (guard?.needsAck && !guardAck.checked) throw new Error('Compare the address and tick the box first.');
        const hash = await sendEvmTransfer(plan, await ensureEvmWallet());
        // Remembered from now on, so a copy-cat of it can be caught next time.
        shield.book().rememberSent(req.to);
        status.textContent = '';
        const link = el('a', { text: 'View transaction', attrs: { href: `${EVM_EXPLORER_TX[req.chain] ?? ''}${hash}`, target: '_blank', rel: 'noopener noreferrer' } });
        status.append(el('p', { class: 'wapp__banner wapp__banner--info' }, [document.createTextNode('Sent. Waiting for confirmation… '), link]));
        actions.hidden = true;
        const result = await waitForEvmReceipt(publicRead(req.chain), hash);
        status.textContent = '';
        const text = result === 'confirmed' ? `Confirmed on ${net.name}.` : result === 'failed' ? 'The transaction failed on-chain. Check the explorer for the reason.' : 'Not confirmed yet. It may still land; check the explorer.';
        status.append(el('p', { class: `wapp__banner wapp__banner--${result === 'confirmed' ? 'ok' : result === 'failed' ? 'warn' : 'info'}` }, [document.createTextNode(`${text} `), el('a', { text: 'View transaction', attrs: { href: `${EVM_EXPLORER_TX[req.chain] ?? ''}${hash}`, target: '_blank', rel: 'noopener noreferrer' } })]));
        if (evmAccount) void loadEvm(evmAccount);
      } catch (e) {
        status.textContent = '';
        status.append(banner('warn', friendlyError(e)));
      } finally {
        sendBusy = false;
        sync();
      }
    });
    actions.append(confirm, cancel);
    if (!canGo) confirm.hidden = true;
    card.append(actions, status);
  }

  function renderSendAssets(): void {
    const { asset } = sendEls();
    if (!asset) return;
    const previous = asset.value;
    asset.textContent = '';
    asset.disabled = true;
    // Your own addresses, so the phone layout can say so before Review (Review refuses them anyway).
    const form = $<HTMLFormElement>('[data-send-form]');
    if (form) form.dataset.own = [address ?? '', evmAccount ?? ''].join(',');
    /** What the phone layout shows for each choice: symbol, name, balance, dollar price and value, picture. */
    const describe = (o: HTMLOptionElement, d: { symbol: string; name: string; amount: number; price: number | null; value: number | null; decimals: number | null; icon?: string | null; native: boolean }): HTMLOptionElement => {
      o.dataset.symbol = d.symbol;
      o.dataset.name = d.name;
      o.dataset.amount = String(d.amount);
      o.dataset.amountText = formatAmount(d.amount);
      if (d.price !== null) o.dataset.price = String(d.price);
      if (d.value !== null) o.dataset.value = String(d.value);
      if (d.decimals !== null) o.dataset.decimals = String(d.decimals);
      if (d.icon) o.dataset.icon = d.icon;
      if (d.native) o.dataset.native = '1';
      return o;
    };
    if (isEvmSend()) {
      if (!evmAccount) return void asset.append(new Option('Connect your Ethereum-style wallet in Swap first', ''));
      const rows = evmHoldings.filter((e) => e.chain === sendChain());
      if (rows.length === 0) return void asset.append(new Option(`No ${CHAINS[sendChain()].name} coins or known tokens found`, ''));
      asset.disabled = false;
      for (const e of rows) asset.append(describe(new Option(`${e.symbol} · ${formatAmount(e.amount)}`, e.mint), { symbol: e.symbol, name: e.name, amount: e.amount, price: e.price, value: e.value, decimals: e.decimals, native: e.mint.endsWith(':native') }));
      if (rows.some((e) => e.mint === previous)) asset.value = previous;
      return;
    }
    if (!address) return void asset.append(new Option('Connect a wallet first', ''));
    if (holdings === null) return void asset.append(new Option(holdingsFailed ? "Couldn't load your tokens. Use Refresh on the Dashboard." : 'Loading your tokens…', ''));
    if (holdings.length === 0) return void asset.append(new Option('This wallet holds no tokens', ''));
    asset.disabled = false;
    // Priced tokens first, so airdropped spam sits at the bottom of the list.
    const ordered = [...holdings.filter((h) => h.value !== null || h.mint === SOL_MINT), ...holdings.filter((h) => h.value === null && h.mint !== SOL_MINT)];
    for (const h of ordered) asset.append(describe(new Option(sendAssetLabel(h, holdings, formatAmount(h.amount), SOL_MINT, shorten), h.mint), { symbol: h.symbol, name: h.name, amount: h.amount, price: h.price, value: h.value, decimals: h.decimals, icon: h.icon, native: h.mint === SOL_MINT }));
    if (holdings.some((h) => h.mint === previous)) asset.value = previous;
  }

  const friendlyError = (e: unknown): string => {
    const m = e instanceof Error ? e.message : 'unknown error';
    return /reject|declin|denied|cancel/i.test(m) ? 'You declined the request in your wallet. Nothing was sent.' : m;
  };
  const banner = (kind: 'ok' | 'warn' | 'info', text: string) => el('p', { class: `wapp__banner wapp__banner--${kind}`, text });

  function rowsList(rows: [string, Node | string][]): HTMLElement {
    const dl = el('dl', { class: 'wapp__rows' });
    for (const [k, v] of rows) dl.append(el('div', {}, [el('dt', { text: k }), el('dd', {}, [typeof v === 'string' ? document.createTextNode(v) : v])]));
    return dl;
  }

  function renderSendReview(plan: SendPlan, sim: Simulation | null, name: string | null, req: SendRequest, plannedAt: number, notice?: string): void {
    const { out } = sendEls();
    if (!out) return;
    out.textContent = '';
    const card = el('div', { class: 'wapp__result' });
    out.append(card);
    const sol = (lamports: bigint) => `${fromSmallestUnit(lamports, 9)} SOL`;
    const toCell = el('span', {}, [name ? el('strong', { text: `${name} ` }) : null, el('code', { class: 'wapp-mono', text: plan.to })]);
    const rows: [string, Node | string][] = [
      ['You send', `${plan.amountText} ${plan.symbol}`],
      ['To', toCell],
      ['Network fee', `about ${sol(plan.feeLamports)}`],
    ];
    if (plan.createsDestAta) rows.push(['Opens recipient account', `about ${sol(plan.rentLamports)}, paid by you`]);
    card.append(el('strong', { text: 'Review before you sign' }), rowsList(rows));
    if (notice) card.append(banner('warn', notice));

    if (plan.mayCharge) {
      card.append(banner('info', 'This token may withhold a transfer fee of its own, so the recipient may receive slightly less.'));
    }
    if (plan.blockers.length === 0) for (const f of shieldFindings(plan.recipient, address, plan.to)) card.append(banner(f.severity === 'warning' ? 'warn' : 'info', f.message));
    // Shield's guard: is it an address you know, a copy-cat of one, or a first time.
    const guard = plan.blockers.length === 0 ? guardRecipient(plan.to, shield.book().list(), address) : null;
    if (guard) for (const f of guard.findings) card.append(banner(f.severity === 'bad' ? 'warn' : f.severity === 'ok' ? 'ok' : 'info', f.severity === 'ok' || f.severity === 'info' ? f.title : `${f.title} ${f.detail}`));
    for (const b of plan.blockers) card.append(banner('warn', b));
    const simBanner = sim ? (sim.ok ? banner('ok', 'Checked: the network would accept this transfer. Nothing has moved yet.') : (console.info('[send] test run failed:', sim.error), banner('warn', explainSendError(sim.error)))) : null;
    if (simBanner) card.append(simBanner);

    const canGo = plan.blockers.length === 0 && sim?.ok === true;
    const ack = el('input', { attrs: { type: 'checkbox', id: 'send-ack' } });
    if (canGo && plan.needsAck) card.append(el('label', { class: 'wapp__check', attrs: { for: 'send-ack' } }, [ack, el('span', { text: 'This address is owned by another program, not a normal wallet. I understand and want to continue.' })]));

    const guardAck = el('input', { attrs: { type: 'checkbox', id: 'send-guard-ack' } });
    if (canGo && guard?.needsAck) card.append(el('label', { class: 'wapp__check', attrs: { for: 'send-guard-ack' } }, [guardAck, el('span', { text: 'I compared every character of this address with the one I meant to use, and it is the same.' })]));

    const status = el('div', { attrs: { 'aria-live': 'polite' } });
    const actions = el('div', { class: 'wapp__row-actions' });
    const confirm = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Confirm in my wallet', attrs: { type: 'button' } });
    const cancel = el('button', { class: 'wapp__btn wapp__btn--ghost', text: canGo ? 'Cancel' : 'Back', attrs: { type: 'button' } });
    const sync = () => (confirm.disabled = !canGo || sendBusy || (plan.needsAck && !ack.checked) || (!!guard?.needsAck && !guardAck.checked));
    sync();
    ack.addEventListener('change', sync);
    guardAck.addEventListener('change', sync);
    cancel.addEventListener('click', () => (out.textContent = ''));
    confirm.addEventListener('click', async () => {
      if (sendBusy) return;
      sendBusy = true;
      sync();
      status.textContent = '';
      status.append(banner('info', 'Waiting for your wallet to approve…'));
      try {
        if (address !== plan.from) throw new Error('The connected wallet changed. Review the transfer again.');
        let active = plan;
        if (Date.now() - plannedAt > 45_000) {
          // The blockhash in the reviewed transaction is about to expire: rebuild it from the same inputs.
          active = await planSend(req);
          const again = active.blockers.length === 0 ? await simulatePlan(active) : null;
          if (active.blockers.length > 0 || !again?.ok) return void renderSendReview(active, again, name, req, Date.now());
          // Never sign something other than what was reviewed: if the rebuild differs (for example it now opens the recipient's
          // token account, with rent), show the new review instead.
          const changed = sendPlanChanged(plan, active);
          if (changed.length > 0) return void renderSendReview(active, again, name, req, Date.now(), `The transfer changed since you reviewed it: ${changed.join('; ')}. Check it again, then confirm.`);
        }
        const signature = await signAndSubmit(active);
        void import('../lib/records').then((r) => r.recordActivity({ address: active.from, network: 'solana', chain: 'solana', kind: 'send', tx: signature, tokenIn: active.mint ?? 'SOL', amountIn: active.amountText }));
        // Remembered from now on, so a copy-cat of it can be caught next time.
        shield.book().rememberSent(active.to);
        status.textContent = '';
        if (simBanner) simBanner.hidden = true; // "no funds have moved" is no longer true once it is sent
        const link = el('a', { text: 'View on Solscan', attrs: { href: `https://solscan.io/tx/${signature}`, target: '_blank', rel: 'noopener noreferrer' } });
        status.append(el('p', { class: 'wapp__banner wapp__banner--info' }, [document.createTextNode('Sent. Waiting for confirmation… '), link]));
        actions.hidden = true;
        const result = await waitForConfirmation(signature);
        status.textContent = '';
        const text = result === 'confirmed' ? 'Confirmed on Solana.' : result === 'failed' ? 'The transaction failed on-chain. Check Solscan for the reason.' : 'Not confirmed yet. It may still land; check Solscan.';
        status.append(el('p', { class: `wapp__banner wapp__banner--${result === 'confirmed' ? 'ok' : result === 'failed' ? 'warn' : 'info'}` }, [document.createTextNode(`${text} `), el('a', { text: 'View on Solscan', attrs: { href: `https://solscan.io/tx/${signature}`, target: '_blank', rel: 'noopener noreferrer' } })]));
        void refresh();
      } catch (e) {
        status.textContent = '';
        status.append(banner('warn', friendlyError(e)));
      } finally {
        sendBusy = false;
        sync();
      }
    });
    actions.append(confirm, cancel);
    if (!canGo) confirm.hidden = true;
    card.append(actions, status);
  }

  async function onSendSubmit(): Promise<void> {
    if (isEvmSend()) return onEvmSendSubmit();
    const { to, amount, out } = sendEls();
    if (!out || !to || !amount) return;
    out.textContent = '';
    const h = selectedHolding();
    const target = to.value.trim();
    const amountText = amount.value.trim();
    if (!address || !h) return void out.append(el('p', { class: 'wapp-error', text: 'Connect a wallet and choose an asset first.' }));
    const problem = checkSendInput({ from: address, target, amountText, decimals: h.decimals, balanceRaw: h.raw, symbol: h.symbol });
    if (problem) return void out.append(el('p', { class: 'wapp-error', text: problem }));
    out.append(el('p', { class: 'wapp-sub', text: 'Checking the transfer…' }));
    try {
      let recipient = target;
      let name: string | null = null;
      if (!isSolanaAddress(target)) {
        recipient = await resolveName(target);
        name = target;
      }
      const req: SendRequest = { from: address, to: recipient, mint: h.mint === SOL_MINT ? null : h.mint, symbol: h.symbol, amountText };
      const plan = await planSend(req);
      const sim = plan.blockers.length === 0 ? await simulatePlan(plan) : null;
      renderSendReview(plan, sim, name, req, Date.now());
    } catch (e) {
      out.textContent = '';
      out.append(el('p', { class: 'wapp-error', text: friendlyError(e) }));
    }
  }

  $('[data-send-form]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    void onSendSubmit();
  });
  $('[data-send-max]')?.addEventListener('click', () => {
    if (isEvmSend()) {
      const e = selectedEvmHolding();
      const { amount: field } = sendEls();
      if (!e || !field) return;
      if (!e.mint.endsWith(':native')) return void (field.value = fromSmallestUnit(BigInt(e.raw), e.decimals));
      // The native coin: leave room for the fee (a plain transfer's gas, with the same margin the review uses).
      void publicRead(e.chain)('eth_gasPrice', []).then((p) => {
        const price = typeof p === 'string' && /^0x[0-9a-fA-F]+$/.test(p) ? BigInt(p) : null;
        if (price !== null) field.value = fromSmallestUnit(maxNativeSend(BigInt(e.raw), (21_000n * 12n * price) / 10n), e.decimals);
      }).catch(() => undefined);
      return;
    }
    const h = selectedHolding();
    const { amount } = sendEls();
    if (!h || !amount || h.decimals === null || h.raw === null) return;
    let raw = BigInt(h.raw);
    if (h.mint === SOL_MINT) raw = raw > BASE_FEE_LAMPORTS ? raw - BASE_FEE_LAMPORTS : 0n; // leave the network fee
    amount.value = fromSmallestUnit(raw, h.decimals);
  });

  // ---- shield tab
  // The network chip and Refresh live in the site's top bar, whenever that bar has room
  // for them (it hides its right-hand side on narrow screens, so there they stay at the top of the page).
  function placeChips(): void {
    const chips = $<HTMLElement>('.wapp__chips');
    const actions = document.querySelector<HTMLElement>('header.nav .nav__actions');
    const home = $<HTMLElement>('.wapp__top');
    if (!chips || !actions || !home) return;
    const wide = window.matchMedia('(min-width: 1081px)').matches;
    if (wide) actions.insertBefore(chips, actions.firstElementChild);
    else if (chips.parentElement !== home) home.append(chips);
  }
  window.matchMedia('(min-width: 1081px)').addEventListener('change', placeChips);
  placeChips();

  // ---- Perps (Hyperliquid), loaded on first open
  let perpsLoaded: Promise<import('./walletPerps').PerpsPage | null> | null = null;
  const perpsPage = (): Promise<import('./walletPerps').PerpsPage | null> =>
    (perpsLoaded ??= import('./walletPerps').then((m) => {
      const host = document.querySelector<HTMLElement>('[data-perps-root]');
      return host ? m.initPerps(host, { evmAccount: () => evmAccount }) : null;
    }));

  // Perps opens fast (owner 2026-12-24): its code and the last market list are fetched while the phone is idle a few seconds after the
  // wallet starts, so the first tap on Perps does not wait for three downloads. The page itself is not started until Perps is opened.
  {
    const warm = (): void => {
      if (perpsListed()) {
        void import('./walletPerps').catch(() => undefined);
        void import('./walletPerpsInline').then((m) => m.preloadPerps()).catch(() => undefined);
        // The trade box and the chart code of a market's page, so the first market opened does not wait for them either.
        void import('./walletPerpsTrade').catch(() => undefined);
        void import('./walletTvChart').catch(() => undefined);
      }
      // Search too (owner 2026-12-24): its code and the Rising list, so the Search tab opens full.
      void import('./walletSearchPage').then((m) => m.readRising()).catch(() => undefined);
      // Settings too, so it opens at once (owner 2026-12-24); it reads nothing from the network.
      void import('./walletSettings').catch(() => undefined);
      // Discover too (owner 2026-12-25): its list is read now, so the tab opens on today's tokens instead of a loading state.
      void swingsLoad.run((a) => a.warmDiscover());
    };
    const idle = (window as unknown as { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    // Not on a slow connection or with data saver on (owner 2026-12-26): there the balances and prices come first, and each page's code
    // is fetched when it is opened.
    if (!slowConnection()) setTimeout(() => (idle ? idle(warm, { timeout: 4000 }) : warm()), 3000);
  }

  // Perps alerts (phase 5): while Perps is listed and an account is followed, it is read once a minute from anywhere in the wallet, so a
  // fill, a take-profit or stop-loss hit or a liquidation risk is told about. The Perps page reads it itself while open.
  if (perpsListed()) {
    void Promise.all([import('./walletPerpsAlerts'), import('../swings/perps/hyperliquid')]).then(([alerts, hl]) => {
      const testnet = perpsTestnet();
      alerts.watchPerpsInBackground({ address: () => perpsAddress(evmAccount), testnet, client: hl.createHlAccountClient({ testnet }), paused: () => currentView() === 'perps' });
    });
    // Loud liquidation pop-ups at 1% and 0.5% (owner 2026-12-16): positions every few seconds, prices live, on every page of the wallet.
    void Promise.all([import('./walletPopups'), import('../swings/perps/hyperliquid')]).then(([pops, hl]) => {
      const testnet = perpsTestnet();
      let stream: Promise<import('../swings/perps/hyperliquid').HlStream> | null = null;
      pops.watchLiquidation({ address: () => perpsAddress(evmAccount), testnet, client: hl.createHlAccountClient({ testnet }), stream: () => (stream ??= Promise.resolve(hl.createHlStream({ testnet }))) });
    });
  }
  // Trending-token pop-ups for everyone, no favourite needed (owner 2026-12-16); rate-limited, off switch in Settings.
  void import('./walletPopups').then((pops) => pops.watchTrending());

  // ---- wiring
  function onRoute(): void {
    // A hash chosen from a clean token path ("/wallet/<chain>/<address>#/send") goes back to the plain wallet address.
    renderChrome();
    const view = currentView();
    if (view === 'swings' || view === 'swap' || view === 'favourites') swings.onShow(view);
    if (view === 'referrals') referrals.onShow();
    if (view === 'giftcard') void giftLoad.run((g) => g.onShow(appHash()));
    if (view === 'social')
      void socialLoad.run((g) => g.onShow()).catch((e: unknown) => {
        if (isStaleCodeError(String((e as Error)?.message ?? e))) reloadForNewVersion();
      });
    if (view === 'dashboard') {
      const slot = document.querySelector<HTMLElement>('[data-giftcard-home]');
      if (slot && giftHome) giftHome.refresh();
      else if (slot) void import('../giftcard/home').then((m) => (giftHome = m.mountGiftHome(slot)));
    }
    if (view === 'activity') {
      swings.onActivityShow();
      // Perps orders on Hyperliquid, under the wallet's own activity, while Perps is listed and an account is followed.
      const perpsHost = document.querySelector<HTMLElement>('[data-perps-activity]');
      if (perpsHost && evmAccount) void import('./walletPerpsActivity').then((m) => m.renderPerpsActivity(perpsHost, { address: perpsAddress(evmAccount), testnet: perpsTestnet() }));
    }
    if (view === 'trades') {
      renderTradesPage();
      // Perps trades on Hyperliquid, above the token trades, for the connected Ethereum-style account.
      const perpsHost = document.querySelector<HTMLElement>('[data-perps-trades]');
      if (perpsHost) void import('./walletPerpsActivity').then((m) => m.renderPerpsActivity(perpsHost, { address: evmAccount ? perpsAddress(evmAccount) : null, testnet: perpsTestnet() }));
    }
    // Search, a page of its own on phones (walletSearchPage.ts); leaving it puts the search box back.
    if (view === 'search') {
      const host = document.querySelector<HTMLElement>('[data-search-root]');
      if (host) void import('./walletSearchPage').then((m) => m.showSearchPage(host));
    } else if (document.documentElement.classList.contains('on-search-page')) void import('./walletSearchPage').then((m) => m.hideSearchPage());
    document.querySelector('[data-search-tab]')?.toggleAttribute('aria-current', view === 'search');
    if (view === 'settings') {
      const host = document.querySelector<HTMLElement>('[data-settings-root]');
      if (host) void import('./walletSettings').then((m) => host.replaceChildren(m.settingsPage()));
    }
    if (view === 'launchbox') launchTools.onShowLaunchBox();
    if (view === 'launch') launchTools.onShowLaunch();
    // Perps (Hyperliquid) is loaded the first time it is opened, and stops its live reads when left.
    if (view === 'perps') void perpsPage().then((p) => p?.show(appHash()));
    else if (perpsLoaded) void perpsLoaded.then((p) => p?.hide());
    if (view === 'send') {
      void loadWeb3();
      swings.onPayShow();
    }
  }
  window.addEventListener('hashchange', onRoute);
  // A pay link (/pay/<name> on the site opens #/send/@<name>): Pay opens with that username filled in as the recipient.
  const prefillPayee = (): void => {
    const m = /^#\/send\/@([a-z0-9_]{3,20})$/i.exec(appHash());
    if (!m) return;
    const to = `@${m[1]!.toLowerCase()}`;
    history.replaceState(null, '', '#/send');
    const fill = (): boolean => {
      const field = $<HTMLInputElement>('[data-send-to]');
      if (!field) return false;
      field.value = to;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    // The form may be cleared when the wallet reconnects a moment later: filled again for a few seconds.
    let tries = 0;
    const again = window.setInterval(() => {
      const field = $<HTMLInputElement>('[data-send-to]');
      if (field && field.value === '') fill();
      if (++tries > 12) window.clearInterval(again);
    }, 500);
    fill();
  };
  prefillPayee();
  window.addEventListener('hashchange', prefillPayee);
  // Only the wallet's own buttons navigate. The site's top bar also carries a data-nav attribute (for its own script), and the
  // Swings tabs and search box now sit inside it, so a bare [data-nav] selector sent every click there to the dashboard.
  document.querySelectorAll<HTMLElement>('[data-wapp] [data-nav]').forEach((b) => b.addEventListener('click', () => (location.hash = `#/${b.dataset.nav}`)));

  $('[data-connect]')?.addEventListener('click', () => {
    const navButton = document.querySelector<HTMLButtonElement>('[data-aretia-wallet-mount] button');
    navButton?.click();
  });
  $('[data-refresh]')?.addEventListener('click', () => void refresh());

  // The balance keeps itself current: while the page is on screen the holdings and their prices are read again quietly (Solana every
  // LIVE_MS, the other networks every LIVE_EVM_MS), and at once when the app comes back to the front. Nothing is cleared while that
  // happens, so the figures simply change in place; the face and the trend line follow the new value (walletBalanceMood.ts).
  let quietBusy = false;
  let lastQuiet = Date.now();
  let lastEvmQuiet = Date.now();
  const quietRefresh = async (everywhere = false): Promise<void> => {
    if (!address || quietBusy || holdings === null || document.hidden) return;
    quietBusy = true;
    lastQuiet = Date.now();
    const mine = loadToken;
    const a = address;
    try {
      const rows = await loadHoldings(a);
      if (mine !== loadToken || a !== address) return;
      holdings = rows;
      holdingsFailed = false;
      kept = false;
      keptFailed = false;
      pricing = false;
      keepBalances(browserStorage(), 'sol', a, rows);
      renderDashboard();
      renderSendAssets();
      if (evmAccount && (everywhere || Date.now() - lastEvmQuiet >= LIVE_EVM_MS)) {
        lastEvmQuiet = Date.now();
        void loadEvm(evmAccount);
      }
    } catch {
      // A failed quiet read keeps the figures on screen; the next one tries again.
    } finally {
      quietBusy = false;
    }
  };
  window.setInterval(() => void quietRefresh(), LIVE_MS);
  // A trade that has just finished, or a deposit being waited for: read every network now.
  window.addEventListener('aretia:holdings-refresh', () => void quietRefresh(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastQuiet > 10_000) void quietRefresh();
  });
  $('[data-hide]')?.addEventListener('click', (e) => {
    amountsHidden = !amountsHidden;
    (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(amountsHidden));
    renderDashboard();
  });
  $('[data-copy]')?.addEventListener('click', async (e) => {
    if (!address) return;
    const btn = e.currentTarget as HTMLElement;
    try {
      await navigator.clipboard.writeText(address);
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = 'Copy address'), 1500);
    } catch {
      // The address is also shown as selectable text.
    }
  });
  // Receive: bring the person to their address, ready to copy.
  // Home: Buy opens the same place as Deposit; the invitation can be put away for good; Stocks opens Discover on the stocks list.
  // Search, as a tab of the bar on phones: the same search the round button opened.
  // Phones: the Search tab opens the Search page.
  $('[data-search-tab]')?.addEventListener('click', () => (location.hash = '#/search'));
  $('[data-dash-buy]')?.addEventListener('click', () => $<HTMLButtonElement>('[data-dash-deposit]')?.click());
  // Home on a phone: the busiest perps as cards, read once (the Perps tab reads the same list).
  {
    const host = $('[data-home-perps]');
    const cards = $('[data-home-perps-cards]');
    if (host && cards && window.matchMedia('(max-width: 720px)').matches) {
      void import('./walletPerpsInline').then(async (m) => {
        try {
          await m.preloadPerps();
        } catch {
          return;
        }
        const rows = m.keptPerps();
        if (!rows || rows.length === 0) return;
        cards.replaceChildren(m.homePerpsCards(rows, (coin) => (location.hash = `#/perps/${encodeURIComponent(coin)}`)));
        host.hidden = false;
      });
    }
  }
  // Home on a phone: the wallet's face beside the balance (the site bar is put away there). It follows the balance's mood and opens the
  // same menu as the face in the site bar.
  {
    const top = $('.wapp-dash__hero-top');
    if (top) {
      const face = document.createElement('button');
      face.type = 'button';
      face.className = 'wapp-home__face';
      face.setAttribute('aria-label', 'Open the menu');
      const paint = (): void => {
        face.textContent = FACES[(document.documentElement.dataset.mood as keyof typeof FACES) ?? 'flat'] ?? FACES.flat;
      };
      paint();
      new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mood'] });
      face.addEventListener('click', () => document.querySelector<HTMLButtonElement>('.wsb-avatar')?.click());
      // The face is no longer shown beside the balance (owner 2026-12-16).
      void face;
      // The balance's trend line (drawn in the site bar, which is put away on Home) is mirrored under the balance.
      const value = top.querySelector('.wapp-dash__value');
      const holder = document.createElement('div');
      holder.className = 'wapp-home__trend';
      holder.setAttribute('aria-hidden', 'true');
      value?.append(holder);
      const mirror = (): void => {
        const t = document.querySelector('.nav .nav-trend');
        holder.replaceChildren(...(t ? [t.cloneNode(true)] : []));
      };
      const watchTrend = (): void => {
        const t = document.querySelector('.nav .nav-trend');
        if (!t) return void setTimeout(watchTrend, 1500);
        mirror();
        new MutationObserver(mirror).observe(t, { subtree: true, attributes: true, childList: true, characterData: true });
      };
      watchTrend();
    }
  }
  {
    const promo = $('[data-home-promo]');
    // Put away until the app is opened again (not for good): the invitation comes back on the next visit.
    const KEY = 'aretia-home-promo-hidden';
    let hidden = false;
    try {
      localStorage.removeItem(KEY);
      hidden = sessionStorage.getItem(KEY) === '1';
    } catch {
      // shown
    }
    if (promo) promo.hidden = hidden;
    $('[data-home-promo-x]')?.addEventListener('click', () => {
      if (promo) promo.hidden = true;
      try {
        sessionStorage.setItem(KEY, '1');
      } catch {
        // shown again on the next redraw
      }
    });
  }
  // Home's Deposit tile opens the same Deposit sheet as the Deposit button above it and in the top bar.
  $('[data-receive]')?.addEventListener('click', () => $<HTMLButtonElement>('[data-dash-deposit]')?.click());

  // The sidebar's lock button: an optional, per-wallet lock for this page on a desktop or laptop (set up in its own window).
  // On a phone or tablet it keeps its old job of disconnecting, which is all it can honestly do there.
  const lock = initWalletLock({
    getAddress: () => address,
    getWalletName: () => walletName,
    disconnect: () => void window.AretiaWallet?.disconnect(),
    async proveOwnership(message) {
      const ctx = window.AretiaWallet?.getWalletContextState() as { signMessage?: (m: Uint8Array) => Promise<Uint8Array> } | undefined;
      if (!ctx?.signMessage) return 'unsupported';
      try {
        await ctx.signMessage(new TextEncoder().encode(message));
        return 'approved';
      } catch {
        return 'declined';
      }
    },
  });
  initNotifications();
  // Inside the Aretia app only: lets phone wallets connect through WalletConnect (no effect on the website).
  initWalletConnectSolana();
  // Inside the Aretia app only: Phantom and Solflare connect and sign through their own app links (no effect on the website).
  // Phone-app only: the Phantom/Solflare return links load only inside the app, so the website never downloads them.
  if (isNativeApp()) void import('./walletDeeplink').then((m) => m.initWalletDeeplinks()).catch(() => undefined);
  // MetaMask and other Ethereum-style wallets connect from the main Connect picker too (walletEvmConnect.ts), and come back on the next visit.
  const evmConnect = initEvmConnect({
    session: evmSession,
    projectId: String(import.meta.env.PUBLIC_WALLETCONNECT_PROJECT_ID ?? ''),
    onAccount: (account, name) => {
      evmWalletName = name;
      setEvmProvider(account && evmSession.provider ? (evmSession.provider as Eip1193Like) : null);
      void loadEvm(account);
      renderChrome();
      // The swap uses the same wallet without asking again.
      swingsLoad.get()?.adoptEvm(name);
      // An open Perps page swaps "Connect wallet to trade" for the order form at once.
      if (perpsLoaded && currentView() === 'perps') void perpsLoaded.then((p) => p?.show(appHash()));
    },
  });
  void evmConnect.resume();
  // "Continue with email" in the Connect picker (Privy embedded wallets); off until PUBLIC_PRIVY_APP_ID is set.
  initEmailWallet(import.meta.env.PUBLIC_PRIVY_APP_ID);
  // Whatever happened above, the sign-in drawn with the page never outlives the app's start (it is replaced, or not wanted).
  document.querySelector('.aew-boot')?.remove();
  document.documentElement.removeAttribute('data-signin-boot');
  // No email sign-in on this build: a click held for it goes to the wallet list instead.
  {
    const w = window as unknown as { __aewTap?: string };
    const btn = document.querySelector<HTMLElement>('header.nav .aw-connect-btn');
    const noEmail = !(window as unknown as { AretiaEmailLogin?: unknown }).AretiaEmailLogin;
    if (noEmail) document.documentElement.removeAttribute('data-signin-desk');
    if (w.__aewTap === 'signin' && noEmail) {
      w.__aewTap = undefined;
      if (btn) { btn.style.opacity = ''; btn.click(); }
    }
  }
  initMoreSheet();
  initLaunchSteps();
  initInsights();
  if (window.matchMedia('(min-width: 1081px)').matches) initTopNav();
  initTopBar();
  initSignOutMenu();
  // Phones: Trending now and Top movers on Home, under the balance (2026-12-13).
  if (window.matchMedia('(max-width: 720px)').matches) void import('./walletHomeFeed').then((m) => m.initHomeFeed());
  initPullRefresh();
  // A dropped connection keeps the page and reconnects by itself (walletConnection.ts).
  void import('./walletConnection').then((c) => c.initConnection());
  initPhoneSidebar();
  initBalanceMood();
  initAppPushTaps();
  initBackButton();
  initBrowserBackClosesOverlays();
  initDiscoverFooter();
  initShadeTaps();
  // The app: this phone gets alerts while Aretia is closed, with no wallet needed (owner 2026-12-27). After the start, so it never slows it.
  if (isNativeApp()) setTimeout(() => void import('./walletDeviceAlerts').then((d) => d.initDeviceAlerts()).catch(() => undefined), 4_000);
  // Discover scrolls like the Perps page now (owner, 2026-12-03): the balance bar, the trend line, Deposit and the bottom bar stay put
  // while the list scrolls, instead of sliding away. walletBarHide.ts is kept, switched off, in case it is wanted back.
  void initBarHide;
  // Only the bottom bar slides away on Discover while swiping up, and comes back on swiping down.
  void import('./walletNavHide').then((m) => m.initNavHide());
  // Tapping the tab you are on closes an open token, or goes back to the top.
  void import('./walletTabRetap').then((m) => m.initTabRetap());
  // Nothing about the phone's bars may stop the wallet from starting.
  try {
    initSystemBars();
  } catch {
    // the bars keep their style
  }
  // Phones: the "Before you send" tips open in a sheet from a link under the send form (the card is beside the form on wider screens).
  const tipsCard = document.querySelector<HTMLElement>('[data-pay-tips-card]');
  document.querySelector('[data-pay-tips]')?.addEventListener('click', () => {
    if (tipsCard) openInsight({ label: 'Before you send', el: tipsCard });
  });

  function clearSessionOutputs(): void {
    for (const sel of ['[data-send-review]']) $(sel)?.replaceChildren();
    for (const sel of ['[data-send-to]', '[data-send-amount]']) {
      const field = $<HTMLInputElement>(sel);
      if (field) field.value = '';
    }
  }

  function onWallet(state: WalletState): void {
    const next = state.account?.address ?? null;
    walletName = state.walletName;
    if (next === address) return void renderChrome();
    // Signed out, or another wallet than last time: nothing of the one before stays on screen.
    if (address || (next && ghost?.sol !== next)) {
      if (!next || ghost?.sol !== next) ghost = null;
      evmHoldings = evmAccount ? evmHoldings : [];
      if (!next && !evmAccount) forgetLook(lookStore);
    }
    address = next;
    // A wallet that has set up a lock is locked before anything of it is drawn; one that has not is left alone.
    lock.onWallet(next);
    clearSessionOutputs();
    swings.onWalletChange();
    launchTools.onWalletChange();
    renderChrome();
    // The Referrals page shows the connected wallet's own link and numbers, so it is drawn again for the new one.
    if (currentView() === 'referrals') referrals.onShow();
    void refresh();
  }
  const wire = () => {
    const api = window.AretiaWallet;
    if (!api) return false;
    api.subscribe(onWallet);
    onWallet(api.getState());
    return true;
  };
  // Clean addresses (/discover, /perps, /pay ...): the address bar shows the page's own path, not /wallet#/...
  installCleanUrls();
  initSidebar();
  // Opened with no page named: go back to the page this person was last on. The Android and iPhone apps always open on the dashboard.
  restorePullReturn();
  const resume = isNativeApp() ? null : viewToResume(browserStorage(), location.pathname, location.hash);
  if (resume) history.replaceState(null, '', `/wallet#/${resume}`);
  onRoute();
  document.documentElement.classList.remove('wapp-booting');
  // Once the page is drawn and idle, fetch the rest so it is ready by the time a tab is opened.
  const startLazy = () => lazyStarters.forEach((f) => f());
  if ('requestIdleCallback' in window) window.requestIdleCallback(startLazy, { timeout: 2000 });
  else setTimeout(startLazy, 800);
  // Last time's balance, before anything has reconnected.
  if (ghost && !address && !evmAccount) {
    const g = ghost;
    const sol = g.sol ? keptBalances<Holding>(browserStorage(), 'sol', g.sol)?.rows : [];
    const evm = g.evm ? keptBalances<EvmHolding>(browserStorage(), 'evm', g.evm)?.rows : [];
    kept = true;
    showKeptPerps(g.evm);
    // Without the lists the total written by the page stays; the tokens come with the wallet.
    if (sol && evm) {
      holdings = sol;
      evmHoldings = evm;
      evmLoaded = true;
      renderDashboard();
    }
    renderChrome();
    // Home's buttons need the wallet: a tap in this moment is done as soon as it is back.
    const tapped: { b: HTMLElement | null } = { b: null };
    const hold = (e: Event): void => {
      if (address || evmAccount || !ghost) return;
      const b = (e.target as Element | null)?.closest<HTMLElement>('[data-dash-deposit], [data-dash-withdraw], [data-dash-move], [data-dash-buy], .nav-balance__deposit, .nav-balance__withdraw');
      if (!b) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      tapped.b = b;
    };
    document.addEventListener('click', hold, true);
    const until = Date.now() + GHOST_MS;
    const watch = window.setInterval(() => {
      if (!address && !evmAccount && ghost && Date.now() < until) return;
      window.clearInterval(watch);
      document.removeEventListener('click', hold, true);
      if (address || evmAccount) {
        tapped.b?.click();
        // A wallet that came back without its other half: stop showing that half.
        window.setTimeout(() => {
          if (!ghost) return;
          ghost = null;
          if (!address && evmAccount) holdings = null;
          if (!evmAccount) evmHoldings = [];
          kept = kept && !!address;
          renderDashboard();
        }, GHOST_MS);
        return;
      }
      // It did not come back: the sign-in shows, as for anyone signed out.
      ghost = null;
      holdings = null;
      evmHoldings = [];
      evmLoaded = false;
      kept = false;
      renderDashboard();
      renderChrome();
    }, 100);
  }
  if (!wire()) {
    // wallet.js loads just before this script; wait briefly if it is a tick behind.
    let tries = 0;
    const t = setInterval(() => {
      if (wire() || ++tries > 40) clearInterval(t);
    }, 100);
  }
}
