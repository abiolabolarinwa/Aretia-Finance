/**
 * Aretia Swings screen for the web wallet: Swap, New Tokens, Markets and Activity.
 *
 * Live: same-chain swaps on Solana (Jupiter, behind the Aretia router). EVM swaps (0x, behind the same
 * router) are built but stay off until the operator switches a chain on and the server reports it; the
 * screen then says "Enabled", otherwise "Off". Nothing is signed without the review screen,
 * and the user's own wallet asks for the final approval.
 *
 * Data leaving the page: Solana swaps send the token pair, amount and wallet address to Jupiter and
 * Aretia's RPC proxy. EVM quotes go to Aretia's /api/swings-0x (which calls 0x); EVM reads go to the
 * chain's public node. Token lists call Aretia's /api/swings-tokens. History stays in this browser.
 */
import { extrasStrip, joinCell, onSignInChange, type ExtrasStrip } from './walletDiscoverExtras';
import { trackSwapTime } from './siteBeacon.js';
import { flushReferrals, registerReferralSigner, swapConfirmed } from './walletReferrals';
import { registerProfileSigner } from '../profile/onboard';
import { createCrossChainRuntime } from './crossChainRuntime.js';
import { mountTokenSearch, OPEN_TOKEN_EVENT } from './walletSearch.js';
import { clearTokenOrigin, openTokenFrom, tokenOrigin } from './walletRoute.js';
import { keptLaunch } from './launchRows.js';
import { SWAP_TOKEN_EVENT, type SwapTokenRequest } from './walletHoldingActions';
import { lookupAddress } from './walletAddressLookup.js';
import { isMarketsHash, parseMarketsHash, parseSwapHash, routeHash, walletTokenPath } from './tokenPageCore.js';
import { stockRows } from '../swings/market/stocks.js';
import { looksJunk } from '../swings/market/junk.js';
import { assetSwitch, takeRequestedAsset } from './walletMarketKinds.js';
import { perpsBoard, preloadPerps } from './walletPerpsInline.js';

/** Where the page is now, as its router reads it (the hash, or a clean token path). */
const hashNow = (): string => routeHash(location.pathname, location.hash);
import { swipeInProgress, BOARD_CHAINS, BOARD_FILL_TO, BOARD_PAGE_SIZE, hideBoardCards, marketBoard, observeBoard, observeMissingCaps, observeVisibleCards, poolKey, updateBoardCards, type FourthChain } from './walletMarketBoard.js';
import { fetchMissingCaps } from './walletMarketCap.js';
import { fetchLivePrices } from './walletMarketPrices.js';
import { overviewBand } from './walletMarketOverview.js';
import { fetchMarketIntel, intelLoading, intelNow } from '../swings/market/intel/client.js';
import { markSelected, marketTable, tableRowKey, updateLiquidityCells, updateLiveCells, updateRatingCells, visibleRowKeys, type TableState } from './walletMarketTable.js';
import { createLiveStream } from './walletLiveStream.js';
import { applyLive, capAtPrice, type LiveUpdate } from '../swings/market/liveFields.js';
import { createBoardFeed, poolKey as boardKey } from '../swings/charts/chainBoard.js';
import { loadAretiaChecks, onAretiaChecks } from '../lib/aretiaChecks.js';
import { createLockQueue } from './walletLocks.js';
import { tokenOpenMode } from './walletNav';
import { checkLock, LOCK_MIN_PCT } from '../swings/market/lock.js';
import { rpcCall } from './walletSend';
import { initReceive } from './walletReceive';
import { createMarketPanel } from './walletMarketPanel.js';
import { PriceOrderStore, evaluateOrders, parseTarget, type OrderSide } from '../swings/account/priceOrders.js';
import { notify, SHOW_MARKET_EVENT } from './walletNotifications.js';
import { mountIsland, selectNewest, type IslandToken } from './walletIsland.js';
import { setAlertsOpener, alertsCard } from './walletAlerts.js';
import { listSkeleton, loadingBlock } from '../lib/loader';
import { clearsMinLiquidity, loadMinLiquidity, saveMinLiquidity } from './walletMinLiquidity.js';
import { ago, askToKeepStorage, listKey, readList, retryDelayMs, saveList } from './walletListCache.js';
import { revokeTx } from '../swings/shield/approvals.js';
import { summariseSwap } from '../swings/account/trades.js';
import { FEE_PERCENT } from '../swings/core/fee.js';
import { preloadChartingLibrary } from './walletTvChart';
import { isDeadMarket } from '../swings/market/dead.js';
import { modeRows } from '../swings/market/marketModes.js';
import { deepSnapshot, fetchDeepRows } from '../swings/market/deepList.js';
import { fetchIndexPage, indexPageOrLastGood, loadPageSize, savePageSize, PAGE_SIZE_CHOICES, pageButtons, showingText, serverSort, indexCovers, type IndexPage, type IndexSort, type IndexWindow } from '../swings/market/pagedList.js';
import { fetchIndexedPages, fetchNativeList, mergeIndexRows, rankIndexRows } from '../swings/mi/clientRows.js';
import { createRatingQueue } from './walletRatings.js';
import { marketFactsOf, riskMemory } from '../swings/market/rowRisk.js';
import { GeckoMarket, RECENT_MIN, type MarketKind, type Window as MarketWindow } from '../swings/market/gecko.js';
import { rowsFromFavourites, rowsFromRecords } from '../swings/market/registryRows.js';
import { applyRatings, fetchRatings } from '../swings/market/ratings.js';
import { HISTORY_SYNCED_EVENT } from './walletSwapTokens';
import { AccountClient, type Session, type Signer } from '../swings/account/client.js';
import { FavouriteStore, type Favourite } from '../swings/account/favourites.js';
import { compactUsd, formatAge, formatChange, formatPrice, sortRows, type MarketRow } from '../swings/market/types.js';
import { dedupeBySymbol } from '../swings/market/credible.js';
import { BULLISH_TEXT, isBullish } from '../swings/market/bullish.js';
import { blocksFor, CHAIN_SHORT, fetchMarketStats, statsFor, type MarketStatsDto } from '../swings/market/marketStats.js';
import { AlertStore, evaluateMoves, PCT_CHOICES, watchKey } from '../swings/account/priceAlerts.js';
import { createToaster } from './walletToast.js';
import { isNativeApp } from '../lib/nativeApp.js';
import { serverAlertsHere } from './walletShade.js';
import { featuredForMarkets } from './walletFeatured';
import { searchTokens as searchEverywhere, type SearchHit } from '../swings/tokens/globalSearch.js';
import { viewStatus } from '../swings/crosschain/view.js';
import { connectWalletConnect, hasSavedSession, isProjectId, restoreWalletConnect } from '../swings/wallet/walletConnect.js';
import { CHAINS, CHAIN_IDS, SCREEN_CHAIN_IDS, HIDDEN_ON_SCREENS, EVM_NATIVE_ADDRESS, SwingsError, type ChainId, type PreparedSwap, type Quote, type SwapExecution, type TokenRecord, type TokenRisk } from '../swings/core/types.js';
import { describeSafety } from '../swings/tokens/safety.js';
import { avatar, createChartPanel } from './walletChart';
import { createTokenPage } from './walletTokenPage';
import { cachedLogo, ensureLogos } from '../swings/tokens/logos.js';
import { WRAPPED_NATIVE } from '../swings/dex/entries.js';
import { bestPayWith, totalOf, type HeldRow } from '../swings/balance/payWith.js';
import { oneTap } from './walletOneTap.js';
import { EMAIL_WALLET_NAME } from './walletEmailCore.js';
import { friendlyBlocker } from './walletFriendly.js';
import { evmToSolanaPanel, tokenAmount, type Eip1193Request } from './walletEvmToSol.js';
import { dollarsHeld, type LocalOrder } from './walletOneBalance.js';
import { crossBuyAvailable } from '../swings/solana/crossBuy.js';
import { HUB_TOKENS } from '../swings/dex/hubs.js';
import { summarizeQuote } from '../swings/core/summary.js';
import { knownSponsorTerms, sponsorTerms } from '../swings/solana/sponsor';
import { setSheetVerb, mountSwapSheet, rateLabel, stageFor, type SheetModel } from './walletSwapSheet';
import { assessMevExposure, wantsPrivate } from '../swings/core/mev.js';
import { normalizeTokenRef } from '../swings/core/token.js';
import type { EvmWalletAdapter } from '../swings/chains/evmWallet.js';
import { evmGasProblem, EvmSession, publicRead, readBalance, readErc20 } from '../swings/chains/evmSession.js';
import { isChainEnabled, loadRuntime, runtime } from '../swings/runtime.js';
import { browserStorage, HISTORY_SAVED_EVENT, lastSwapOf, repeatLabel, SwapHistory, type HistoryItem } from '../swings/history.js';
import { AretiaRouter, explainNoRoute } from '../swings/router/router.js';
import { fetchSizeImpact, searchTokens, SOL_MINT, type Quote as JupiterQuote, type TokenInfo } from './walletSwap';
import { closeInsight, openInsight } from './walletInsights';
import { stopRecords } from '../lib/records';
import { canAfford, loadSlippage, quickAmountsFor, saveSlippage } from './walletQuickTrade';
import { allInLine } from './walletAllIn';
import { KNOWN_TOKENS, SLIPPAGE_PRESETS_BPS, autoSlippage, defaultSlippageBps, fromSmallestUnit, retrySlippageBps, toSmallestUnit } from './walletTools';
import { cushionUnits, FEE_CUSHION, shareOfBalance, SHARES, type Share } from './walletAmount.js';
import { imitationChip } from '../lib/imitationChip';

/** Fired on the window when the Ethereum-style account connected in the swap changes; `detail` is the address or null. */
/** Below this much SOL a Solana trade can fail for its fee or a new token account's rent (about 0.00204 SOL). */
const SOLANA_GAS_MIN_LAMPORTS = 3_000_000n;
export { EVM_ACCOUNT_EVENT } from './walletEvmEvent';
import { EVM_ACCOUNT_EVENT, setEvmProvider, type Eip1193Like } from './walletEvmEvent';

export interface SwingsHolding {
  mint: string;
  symbol: string;
  name: string;
  icon: string | null;
  amount: number;
  raw: string | null;
  decimals: number | null;
}

export interface SwingsHost {
  getAddress(): string | null;
  /** The name of the wallet connected in the sidebar (for example MetaMask), so the same wallet can be reused on EVM networks. */
  getWalletName(): string | null;
  /** The Ethereum-style wallet connected from the Connect picker (MetaMask and others), reused here without asking again. */
  getEvmWalletName?(): string | null;
  getHoldings(): SwingsHolding[] | null;
  /** What the Ethereum-style wallet holds, per network (for "Your position" on a token page). */
  getEvmHoldings?(): { chain: string; address: string; amount: number }[];
  refresh(): Promise<void>;
}

const EXPLORER_TX: Readonly<Record<ChainId, string>> = {
  solana: 'https://solscan.io/tx/',
  ethereum: 'https://etherscan.io/tx/',
  bnb: 'https://bscscan.com/tx/',
  polygon: 'https://polygonscan.com/tx/',
  base: 'https://basescan.org/tx/',
  robinhood: 'https://robinhoodchain.blockscout.com/tx/',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; attrs?: Record<string, string> } = {}, children: (Node | null | false)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}

/** An amount for the screen: long tails are cut (the transaction keeps every digit), small values keep six significant digits. */
export function shortAmount(v: string): string {
  const [whole = '', frac = ''] = v.split('.');
  if (frac.length <= 8) return v;
  const lead = /^0*/.exec(frac)![0].length;
  const kept = frac.slice(0, Math.max(8, lead + 6)).replace(/0+$/, '');
  return kept ? `${whole}.${kept}` : whole;
}
const short = (a: string): string => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
/** A stroked 24x24 icon from one path, built as real SVG so nothing is parsed from text. */
function icon(path: string, size = 18): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}
const banner = (kind: 'warn' | 'info' | 'ok', text: string): HTMLElement => el('p', { class: `wapp__banner wapp__banner--${kind}`, text });
const isEvm = (c: ChainId): boolean => CHAINS[c].kind === 'evm';
/** Says plainly which engine produced a quote: Aretia's own routing, or a non-core aggregator. */
/** The name of each Markets list, written at the right of the list's heading on phones (opposite the network's name). */
const LIST_LABEL: Readonly<Record<string, string>> = { liquidity: 'All', trending: 'Trending', rising: 'Rising', top: 'Top', gainers: 'Gainers', new: 'New' };
const providerLabel = (id: string): string => (id === 'aretia' || id === 'aretia-sol' ? 'Aretia Router (direct from the venues)' : id === 'jupiter' ? 'Jupiter (outside aggregator)' : id === '0x' ? '0x (outside aggregator)' : id);

type Phase = 'idle' | 'quoting' | 'quoted' | 'preparing' | 'review' | 'signing' | 'tracking' | 'done';

const WC_PROJECT_ID = String(import.meta.env.PUBLIC_WALLETCONNECT_PROJECT_ID ?? '');
/** Where the Aretia fee goes on EVM networks. Set it in Cloudflare (Pages settings); until then EVM swaps are paused. */
const EVM_FEE_ADDRESS = String(import.meta.env.PUBLIC_ARETIA_EVM_FEE_ADDRESS ?? '');

export function initSwings(host: SwingsHost): { onShow(view: 'swings' | 'swap' | 'favourites'): void; onPayShow(): void; onWalletChange(): void; onActivityShow(): void; warmDiscover(): void; adoptEvm(name: string | null): void; evmAccount(): string | null; revokeEvm(chain: ChainId, token: string, spender: string, via?: 'permit2'): Promise<string> } {
  const root = document.querySelector<HTMLElement>('[data-pane="swings"]');
  if (!root) return { onShow() {}, onPayShow() {}, onWalletChange() {}, onActivityShow() {}, warmDiscover() {}, adoptEvm() {}, evmAccount: () => null, revokeEvm: () => Promise.reject(new Error('Not available here.')) };
  const panel = (name: string): HTMLElement => root.querySelector<HTMLElement>(`[data-sw-panel="${name}"]`)!;
  const swapPanel = panel('swap');
  /** Set once the docked token panel exists: draws it again after the swap card is handed back. */
  let refreshDockedSwap: (() => void) | null = null;
  // Swaps and moves are listed in the sidebar's Activity page, not in a tab here.
  const activityPanel = document.querySelector<HTMLElement>('[data-swings-activity]') ?? el('div');
  // Pay holds the cash-out and USDC-transfer screens; they are built here because they share this page's wallet and router.
  const rampPanel = document.querySelector<HTMLElement>('[data-pay-panel="ramp"]')!;
  const movePanel = document.querySelector<HTMLElement>('[data-transfer-pane="move"]')!;
  const planPanel = document.querySelector<HTMLElement>('[data-transfer-pane="plan"]')!;

  // Tokens the user picked, by address: names and icons only. Decimals are re-read from the chain.
  const picked = new Map<string, TokenInfo>();
  // The swap engine (routes on every exchange) is loaded when it is first needed, or quietly once the page has settled (2026-12-20,
  // speed): it was the largest part of what Discover fetched before showing anything. The connected EVM wallet is handed to it on creation.
  let liveMod: Promise<typeof import('../swings/live.js')> | null = null;
  const liveEngine = (): Promise<typeof import('../swings/live.js')> => (liveMod ??= import('../swings/live.js'));
  let routerP: Promise<AretiaRouter> | null = null;
  let evmAdapter: EvmWalletAdapter | null = null;
  const getRouter = (): Promise<AretiaRouter> =>
    (routerP ??= liveEngine().then((m) => {
      const r = m.createLiveRouter({
        evmFeeAddress: EVM_FEE_ADDRESS,
        heldOthers: () => (host.getHoldings() ?? []).map((h) => ({ mint: h.mint, symbol: h.symbol })),
        knownToken: (mint) => picked.get(mint) ?? null,
      });
      if (evmAdapter) m.registerEvmWallet(r, evmAdapter);
      return r;
    }));
  /** Hands the connected EVM wallet to the swap engine, now if it is loaded, else when it is. */
  const linkEvm = (a: EvmWalletAdapter): void => {
    evmAdapter = a;
    if (routerP) void Promise.all([liveEngine(), routerP]).then(([m, r]) => m.registerEvmWallet(r, a));
  };
  const warm = (): void => void getRouter().catch(() => undefined);
  if (typeof window.requestIdleCallback === 'function') window.setTimeout(() => window.requestIdleCallback(warm, { timeout: 4000 }), 2500);
  else window.setTimeout(warm, 3000);
  const evm = new EvmSession();
  // A lock, an account switch or a network change inside the wallet shows here at once, and a quote made for another
  // account (or for a wallet that has locked) is dropped; unlocking prices the swap again.
  /** Tells the dashboard which Ethereum-style account is connected (or null), so it can show that account's holdings. */
  const announceEvm = (): void => {
    setEvmProvider(evm.account ? (evm.provider as Eip1193Like | null) : null);
    window.dispatchEvent(new CustomEvent(EVM_ACCOUNT_EVENT, { detail: evm.account }));
  };
  evm.onChange = ({ accountChanged }) => {
    if (accountChanged) {
      resetQuote();
      announceEvm();
    }
    render();
  };
  // One chart for the swap screen, moved between redraws so it is not rebuilt every time the screen changes.
  const swapChart = createChartPanel();
  // These nodes live for the whole page. A browser reloads an iframe whenever it, or anything above it, is taken out of the
  // page and put back, so the chart's ancestors must never be rebuilt: a render only refills the swap card and the details.
  const swapCard = el('div', { class: 'wapp__card wapp__swap' });
  const swapChartCard = el('div', { class: 'wapp__card' }, [swapChart.element]);
  const swapSide = el('div', { class: 'wapp__trade-side' }, [swapChartCard]);
  const swapGrid = el('div', { class: 'wapp__grid wapp__grid--trade' }, [swapCard, swapSide]);
  swapPanel.append(swapGrid);
  // The Swap page wears the token page's layout (the token's numbers across the top, its chart on the left, the swap on the right): which tab is
  // showing, the box that holds that page, and which token it was last opened for.
  let activeTab = '';
  let stageEl: HTMLElement | null = null;
  let stagePage: ReturnType<typeof createTokenPage> | null = null;
  let stageKey = '';
  const history = new SwapHistory(browserStorage());
  const account = new AccountClient(browserStorage());
  const favourites = new FavouriteStore(browserStorage());
  const alerts = new AlertStore(browserStorage());
  const orders = new PriceOrderStore(browserStorage());
  const toaster = createToaster();
  // Saved token lists are meant to stay on the phone: ask for the storage not to be cleared.
  askToKeepStorage();
  /** Opens a token's chart and details, as a tapped notification in the bell does. */
  const openTokenChart = (token: { chain: string; address: string; symbol: string; name: string }, icon: string | null): void => {
    window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { ...token, icon } }));
  };
  let alertsChanged: () => void = () => undefined;

  /**
   * Checks the favourites' prices and pops an alert for any that has moved by the chosen percentage since it was starred
   * (or last alerted). Runs only while the page is open and visible: nothing watches prices for a closed page.
   */
  async function checkFavouritePrices(): Promise<void> {
    if (document.hidden) return;
    const favs = favourites.list();
    if (favs.length === 0) return;
    let rows: MarketRow[];
    try {
      rows = await rowsFromFavourites(favs);
    } catch {
      return;
    }
    const items = rows.map((r) => ({ chain: r.chain, address: r.address, symbol: r.symbol, icon: r.icon, priceUsd: r.priceUsd }));
    const res = evaluateMoves(items, alerts.baselines(), alerts.pct(), Date.now());
    alerts.record(res.baselines, res.alerts);
    // A burst is capped so the pop-ups do not run on for minutes; every alert is still listed on the Favourites page.
    res.alerts.forEach((a, i) => {
      const up = a.movePct > 0;
      const note = { title: `${a.symbol} ${up ? '▲ +' : '▼ '}${a.movePct.toFixed(1)}%`, detail: `${formatPrice(a.price)}, was ${formatPrice(a.baseline)}`, tone: up ? 'up' : 'down', icon: a.icon } as const;
      const token = { chain: a.chain, address: a.address, symbol: a.symbol, name: favourites.list().find((f) => f.chain === a.chain && f.address === a.address)?.name ?? a.symbol };
      if (i < 5 && !isNativeApp()) toaster.show({ ...note, onTap: () => openTokenChart(token, a.icon) });
      // Every alert goes to the bell; a burst rings once, for the biggest move. In the app, a phone the server already alerts is not told twice.
      notify({ ...note, token }, { quiet: i > 0, bellOnly: isNativeApp() && serverAlertsHere() });
    });
    if (res.alerts.length > 0) alertsChanged();
  }
  /** Latest price seen for each token that has a price order, so the Swap page can show it beside the target. */
  const orderPrices: Record<string, number | null> = {};
  let ordersChanged: () => void = () => undefined;
  /** Which order token each followed pool prices (pool key -> token key). */
  let orderPools = new Map<string, string>();

  /** A notification from the system (outside the page), for when the person is looking at another tab or window. Asked for when the first order is set. */
  function systemNotify(title: string, body: string, icon: string | null, open?: () => void): void {
    try {
      // In the phone app the phone's own notifications carry alerts (owner 2026-12-20: one set only).
      if (isNativeApp() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      if (!document.hidden && document.hasFocus()) return;
      const n = new Notification(title, { body, ...(icon ? { icon } : {}), tag: `aretia-order-${title}` });
      n.onclick = () => {
        window.focus();
        n.close();
        open?.();
      };
    } catch {
      // Not allowed here: the bell and the pop-up still have it.
    }
  }

  /** Tells the person about every watching order the latest prices have reached, once each. */
  function reportOrderHits(): void {
    const hits = evaluateOrders(orders.watching(), orderPrices);
    hits.forEach(({ order, price }, i) => {
      orders.markHit(order.id, price);
      const note = { title: `${order.symbol} reached ${formatPrice(order.targetUsd)}`, detail: `Your ${order.side} price. Now ${formatPrice(price)}. Open it to swap.`, tone: 'info', icon: order.icon } as const;
      const token = { chain: order.chain, address: order.address, symbol: order.symbol, name: order.name };
      if (i < 5 && !isNativeApp()) toaster.show({ ...note, onTap: () => openTokenChart(token, order.icon) });
      notify({ ...note, token }, { quiet: i > 0 });
      if (i < 3) systemNotify(note.title, note.detail, order.icon, () => openTokenChart(token, order.icon));
    });
    if (hits.length > 0) {
      pushOrders();
      ordersChanged();
    }
  }

  // The price of each order's token is read from its pool on the chain every two seconds, so a price that touches the target only briefly is
  // still caught. It keeps reading while the tab is in the background (the browser may slow it to about once a minute there).
  const orderFeed = createBoardFeed({
    everyMs: 2_000,
    isHidden: () => false,
    onPrices: (list) => {
      for (const c of list) {
        const token = orderPools.get(c.key);
        if (token) orderPrices[token] = c.usd;
      }
      reportOrderHits();
    },
  });

  /**
   * Finds each order token's main pool and price, and tells the person about each order that has reached its target. Runs every 30 seconds,
   * also while the tab is in the background; between runs the chain reads above follow the price. It never trades: the person opens the swap
   * and confirms it themselves.
   */
  async function checkPriceOrders(): Promise<void> {
    const watching = orders.watching();
    if (watching.length === 0) {
      orderPools = new Map();
      orderFeed.setPools([]);
      return;
    }
    const seen = new Map(watching.map((o) => [`${o.chain}:${o.address}`, o]));
    let rows: MarketRow[];
    try {
      rows = await rowsFromFavourites([...seen.values()].map((o) => ({ chain: o.chain, address: o.address, symbol: o.symbol, name: o.name, icon: o.icon, addedAt: o.createdAt })));
    } catch {
      return;
    }
    const pools = new Map<string, string>();
    for (const r of rows) {
      const token = watchKey(r.chain, r.address);
      // A chain price already arriving for this token is newer than the price service's; it is not replaced.
      if (r.priceUsd !== null && !(r.pool && orderPools.has(boardKey(r.chain, r.pool)) && orderPrices[token] != null)) orderPrices[token] = r.priceUsd;
      if (r.pool) pools.set(boardKey(r.chain, r.pool), token);
    }
    orderPools = pools;
    orderFeed.setPools(rows.filter((r) => r.pool).map((r) => ({ chain: r.chain, pool: r.pool, address: r.address })));
    reportOrderHits();
    ordersChanged();
  }
  setTimeout(() => void checkPriceOrders(), 6_000);
  setInterval(() => void checkPriceOrders(), 30_000);
  setTimeout(() => void checkFavouritePrices(), 8_000);
  setInterval(() => void checkFavouritePrices(), 30_000);
  let accountMessage: string | null = null;
  let accountBusy = false;

  /** Who would sign: the Ethereum-style wallet on an Ethereum-style network, otherwise the wallet connected in the sidebar. */
  function signerNow(): Signer | null {
    return signerFor(isEvm(s.chain) ? 'evm' : 'solana');
  }
  /** The connected wallet of one family: the Ethereum-style wallet, or the wallet connected in the sidebar. */
  function signerFor(family: 'solana' | 'evm'): Signer | null {
    if (family === 'evm') {
      const adapter = evm.adapter;
      const address = evm.account;
      if (!adapter || !address) return null;
      const hex = (m: string): string => '0x' + [...new TextEncoder().encode(m)].map((b) => b.toString(16).padStart(2, '0')).join('');
      return { family: 'evm', address, sign: (m) => adapter.signMessage(hex(m), address) };
    }
    const address = host.getAddress();
    const ctx = (window as unknown as { AretiaWallet?: { getWalletContextState(): { signMessage?: (m: Uint8Array) => Promise<Uint8Array> } } }).AretiaWallet?.getWalletContextState();
    const signMessage = ctx?.signMessage;
    if (!address || !signMessage) return null;
    return {
      family: 'solana',
      address,
      sign: async (m) => {
        // Wallets answer with the signature bytes, or (some, including the email wallet's bridge) an object or array holding them.
        const r = (await signMessage(new TextEncoder().encode(m))) as unknown;
        const pick = (v: unknown): Uint8Array | null => (v instanceof Uint8Array ? v : Array.isArray(v) ? pick(v[0]) : v && typeof v === 'object' && 'signature' in v ? pick((v as { signature: unknown }).signature) : typeof v === 'string' ? Uint8Array.from(atob(v), (c) => c.charCodeAt(0)) : null);
        const bytes = pick(r);
        if (!bytes) throw new Error('The wallet did not return a signature.');
        let bin = '';
        for (const b of bytes) bin += String.fromCharCode(b);
        return btoa(bin);
      },
    };
  }
  registerReferralSigner(signerNow);
  registerProfileSigner(signerNow);
  const sessionNow = (): Session | null => {
    const sg = signerNow();
    return sg ? account.session(sg.family, sg.address) : null;
  };

  /** Brings this device and the wallet's saved copy together: favourites both ways, swap history both ways. */
  async function syncAccount(session: Session): Promise<void> {
    const data = await account.get(session);
    const onlyHere = favourites.merge(data.favourites as unknown as Favourite[]);
    for (const f of onlyHere) await account.setFavourite(session, f, true);
    history.merge(data.trades);
    const mine = history.list(session.address);
    if (mine.length > 0) await account.saveTrades(session, mine);
    if (data.trades.length > 0) window.dispatchEvent(new Event(HISTORY_SYNCED_EVENT));
  }
  const redrawAccount = (): void => {
    markets.draw();
    renderActivity();
  };
  async function signInNow(): Promise<void> {
    const sg = signerNow();
    if (!sg || accountBusy) return;
    accountBusy = true;
    accountMessage = null;
    redrawAccount();
    try {
      const session = await account.signIn(sg);
      void flushReferrals();
      await syncAccount(session);
      pushOrders();
      accountMessage = 'Saved. Your watchlist and swaps now follow this wallet.';
    } catch (e) {
      accountMessage = e instanceof SwingsError || e instanceof Error ? (/reject|declin|denied/i.test(e.message) ? 'The sign-in was declined, so nothing was saved.' : e.message) : 'Signing in did not work. Try again.';
    }
    accountBusy = false;
    redrawAccount();
  }
  function autoSync(): void {
    const session = sessionNow();
    if (session) void syncAccount(session).then(() => { redrawAccount(); pushOrders(); }).catch(() => undefined);
    // The other wallet too (Solana beside an EVM wallet, or the reverse), when it is signed in: its trades come from the account as well.
    for (const [family, who] of [['solana', host.getAddress()], ['evm', evm.account]] as const) {
      if (!who || (session && session.address.toLowerCase() === who.toLowerCase())) continue;
      const other = account.session(family, who);
      if (!other) continue;
      void account
        .get(other)
        .then((data) => {
          history.merge(data.trades);
          const mine = history.list(who);
          if (mine.length > 0) void account.saveTrades(other, mine).catch(() => undefined);
          if (data.trades.length > 0) window.dispatchEvent(new Event(HISTORY_SYNCED_EVENT));
        })
        .catch(() => undefined);
    }
  }
  /** Copies the price orders to the wallet's saved data so the server can watch them while the page is closed (only when signed in). */
  const pushOrders = (): void => {
    const session = sessionNow();
    if (!session) return;
    void account
      .call<{ reached: { id: string; price: number }[] }>(session, { op: 'orders', orders: orders.watching() }, '/api/swings-notify')
      .then((r) => {
        // An order the server has already reported is marked here too, so the page does not report it a second time.
        for (const h of r.reached ?? []) orders.markHit(h.id, h.price);
      })
      .catch(() => undefined);
  };
  const pushTrades = (): void => {
    const session = sessionNow();
    if (session) void account.saveTrades(session, history.list(session.address)).catch(() => undefined);
  };
  // Owner 2026-12-19: every finished trade goes to the account of the wallet it belongs to as soon as it is saved, whichever wallet
  // signed (a Solana buy paid from an EVM wallet is the Solana wallet's), so Trades, the Assets % and the chart's Entry line follow
  // the person to every device. A wallet that is not signed in keeps it on this device until it signs in (syncAccount merges then).
  window.addEventListener(HISTORY_SAVED_EVENT, (e) => {
    const who = (e as CustomEvent<{ account?: string }>).detail?.account;
    if (!who) return;
    const s = account.session(who.startsWith('0x') ? 'evm' : 'solana', who);
    if (s) void account.saveTrades(s, history.list(who)).catch(() => undefined);
  });

  /** The line that says whether favourites and swaps are saved to the wallet, with the one button to turn that on or off. */
  function accountBar(): HTMLElement {
    const bar = el('div', { class: 'wapp-acct' });
    const session = sessionNow();
    const sg = signerNow();
    if (session) {
      const off = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Sign out', attrs: { type: 'button' } });
      off.addEventListener('click', () => {
        account.signOut(sg!.family, sg!.address);
        accountMessage = null;
        redrawAccount();
      });
      const wipe = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Delete my saved data', attrs: { type: 'button' } });
      wipe.addEventListener('click', () => {
        if (!window.confirm('Delete everything Aretia has saved for this wallet: email, country, transaction records, watchlist, swap history, alerts and price orders? This cannot be undone. Your coins and your wallet are not affected. Your @username, posts and gift cards stay.')) return;
        stopRecords();
        wipe.disabled = true;
        void account
          .deleteAll(session)
          .then((failed) => {
            account.signOut(sg!.family, sg!.address);
            accountMessage = failed.length ? 'Most of your saved data was deleted; some could not be reached. Try again or contact us.' : 'Deleted. If you have a @username, posts or gift cards, those stay. Contact us to remove them.';
          })
          .catch((e: unknown) => (accountMessage = e instanceof Error ? e.message : 'Not deleted. Try again.'))
          .finally(() => redrawAccount());
      });
      bar.append(el('span', { class: 'wapp__fine', text: `Saved to ${short(session.address)}: your watchlist and swaps follow this wallet on every device.` }), off, wipe);
    } else if (sg) {
      const on = el('button', { class: 'wapp__btn wapp__btn--ghost', text: accountBusy ? 'Waiting for your wallet…' : 'Save to my wallet', attrs: { type: 'button' } });
      on.disabled = accountBusy;
      on.addEventListener('click', () => void signInNow());
      bar.append(on, el('span', { class: 'wapp__fine', text: 'Sign a free message (it is not a transaction and cannot move funds) to keep favourites and swap history on every device.' }));
    } else bar.append(el('span', { class: 'wapp__fine', text: 'Connect a wallet to save favourites and swaps to it.' }));
    if (accountMessage) bar.append(el('span', { class: 'wapp__fine', text: accountMessage }));
    return bar;
  }
  const chainRuntime = createCrossChainRuntime(evm, (c) => isChainEnabled(c), () => host.getAddress());
  // Buying on another network exists only on a build with PUBLIC_CROSSCHAIN_SWAP_ENABLED=1, which is what puts its pane in the page.
  const tradePanel = document.querySelector<HTMLElement>('[data-transfer-pane="trade"]');
  // Move USDC, Plan, Buy on another network and cash in/out are loaded the first time one of them is opened (2026-12-20, speed):
  // most visits never open them, and they were a large part of Discover's code. Each only starts work (resuming a move, polling) when drawn.
  let payPanels: Promise<{
    crossChain: ReturnType<typeof import('./walletCrossChain.js').initCrossChain>;
    planTab: ReturnType<typeof import('./walletPlan.js').initPlan>;
    crossTrade: ReturnType<typeof import('./walletCrossTrade.js').initCrossTrade> | null;
    ramp: ReturnType<typeof import('./walletRamp.js').initRamp>;
  }> | null = null;
  const panels = (): NonNullable<typeof payPanels> =>
    (payPanels ??= Promise.all([import('./walletCrossChain.js'), import('./walletPlan.js'), import('./walletCrossTrade.js'), import('./walletRamp.js'), import('./walletOnramp.js')]).then(async ([cc, pl, ct, rp, on]) => {
      const crossChain = cc.initCrossChain(movePanel, chainRuntime);
      const planTab = pl.initPlan(planPanel, chainRuntime);
      const crossTrade = tradePanel ? ct.initCrossTrade(tradePanel, chainRuntime, await getRouter()) : null;
      const ramp = rp.initRamp(rampPanel, evm, () => host.getAddress(), (c) => isChainEnabled(c));
      // Buy and sell with cash through Transak, above the MoonPay screen; shown only when the server has it set up.
      on.mountOnramp(rampPanel, { solana: () => host.getAddress(), evm: () => evm.account });
      return { crossChain, planTab, crossTrade, ramp };
    }));
  const s = {
    chain: 'solana' as ChainId,
    from: null as TokenInfo | null,
    to: null as TokenInfo | null,
    amount: '',
    // The slippage this person chose last time stays their choice; with none, it is worked out for each token as before.
    slippageBps: loadSlippage(browserStorage()) ?? 50,
    slippageTouched: loadSlippage(browserStorage()) !== null,
    /** Opened from a token's Markets page: the slippage worked out from how that token is behaving, and why (autoSlippage). */
    marketSlippage: null as { bps: number; reason: string | null } | null,
    /** Solana only: send privately through Jito, with a small tip. null: decided for each trade (only those bots are likely to target). */
    protect: null as boolean | null,
    phase: 'idle' as Phase,
    quote: null as Quote | null,
    alternatives: [] as Quote[],
    /** What each provider said when it gave no route. `answered` means it replied that it has none; otherwise it did not reply. */
    failures: [] as { text: string; answered: boolean }[],
    prepared: null as PreparedSwap | null,
    extraBlockers: [] as string[],
    /** Base, USDC in and no ETH for gas: the swap Aretia can send for the person, paid back in USDC (walletGasBuy.ts). */
    gasOffer: null as null | { swap: import('../swings/dex/evmV3.js').InspectedV3Swap; fee: bigint; amount: bigint; busy: boolean; note: string },
    sizeImpact: null as number | null,
    execution: null as SwapExecution | null,
    error: null as string | null,
    notice: null as string | null,
    /** Solana only: the wallet's SOL, which pays every network fee (null until read). */
    gas: { owner: '', lamports: null as bigint | null },
    picker: null as null | { side: 'from' | 'to'; query: string; results: TokenInfo[]; loading: boolean },
    walletChoices: null as null | { uuid: string; name: string }[],
    /** The safety assessment of the token being bought, keyed so a slow answer for an old token is ignored. */
    safety: { key: '', loading: false, risk: null as TokenRisk | null, acknowledged: false },
    seq: 0,
    /** When the price on screen was read, and when its transaction was last built and checked (ms). */
    quotedAt: 0,
    preparedAt: 0,
    /** The wallet said it never sent the batch: offer to send the same swap one step at a time. */
    stepByStep: false,
    /** The balance of the token being paid on an EVM network, read once per wallet and token (Solana's comes from the dashboard). */
    balance: { key: '', raw: null as bigint | null },
  };

  const accountFor = (chain: ChainId): string | null => (isEvm(chain) ? evm.account : host.getAddress());

  // ------------------------------------------------------------------ token selection

  /**
   * A token's checked decimals (and, on EVM networks, its symbol and name) never change, so each check is kept on the device and a token
   * seen before fills the swap box at once (owner 2026-12-25). Reads still under way are shared, so a row touched just before is joined.
   */
  const FACTS_KEY = 'aretia-token-facts-v1';
  const factsInFlight = new Map<string, Promise<TokenInfo | null>>();
  const factsKey = (chain: ChainId, mint: string): string => `${chain}:${isEvm(chain) ? mint.toLowerCase() : mint}`;
  function readFacts(): Record<string, { mint: string; symbol?: string; name?: string; decimals: number }> {
    try {
      const v = JSON.parse(localStorage.getItem(FACTS_KEY) ?? '{}') as unknown;
      return v && typeof v === 'object' ? (v as Record<string, { mint: string; symbol?: string; name?: string; decimals: number }>) : {};
    } catch {
      return {};
    }
  }
  function keepFacts(chain: ChainId, t: TokenInfo): void {
    try {
      const all = readFacts();
      all[factsKey(chain, t.mint)] = { mint: t.mint, decimals: t.decimals, ...(isEvm(chain) ? { symbol: t.symbol, name: t.name } : {}) };
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete all[k];
      localStorage.setItem(FACTS_KEY, JSON.stringify(all));
    } catch {
      // storage full or blocked: the chain is asked next time
    }
  }
  async function describeToken(chain: ChainId, info: TokenInfo): Promise<TokenInfo | null> {
    const key = factsKey(chain, info.mint);
    const kept = readFacts()[key];
    if (kept && Number.isInteger(kept.decimals) && kept.decimals >= 0) return { ...info, mint: kept.mint, decimals: kept.decimals, ...(kept.symbol ? { symbol: kept.symbol } : {}), ...(kept.name ? { name: kept.name } : {}) };
    const running = factsInFlight.get(key);
    const read = running ?? describeOnChain(chain, info);
    if (!running) {
      factsInFlight.set(key, read);
      void read.finally(() => factsInFlight.delete(key)).catch(() => undefined);
    }
    const got = await read;
    if (got) keepFacts(chain, got);
    return got ? { ...info, mint: got.mint, decimals: got.decimals, ...(isEvm(chain) ? { symbol: got.symbol, name: got.name } : {}) } : null;
  }
  async function describeOnChain(chain: ChainId, info: TokenInfo): Promise<TokenInfo | null> {
    if (!isEvm(chain)) {
      const decimals = await (await liveEngine()).onchainDecimals(info.mint).catch(() => null);
      return decimals === null ? null : { ...info, decimals };
    }
    if (info.mint === EVM_NATIVE_ADDRESS) return { ...info, symbol: CHAINS[chain].nativeSymbol, decimals: CHAINS[chain].nativeDecimals };
    const ref = normalizeTokenRef(chain, info.mint);
    if (!ref) return null;
    const facts = await readErc20(publicRead(chain), ref.address);
    return facts ? { ...info, mint: ref.address, symbol: facts.symbol, name: facts.name || info.name, decimals: facts.decimals } : null;
  }

  /** Fills the Swap box with an earlier swap's two tokens and amount. Nothing is sent: a fresh quote is read and the person confirms it. */
  async function repeatSwap(item: HistoryItem): Promise<void> {
    if (!item.fromAddress || !item.toAddress) return;
    s.marketSlippage = null;
    const token = (mint: string, symbol: string): TokenInfo => ({ mint, symbol, name: symbol, decimals: 0, icon: null, verified: null });
    if (item.chain !== s.chain) {
      s.chain = item.chain;
      s.from = null;
      s.to = null;
    }
    await pick('from', token(item.fromAddress, item.fromSymbol), item.chain);
    await pick('to', token(item.toAddress, item.toSymbol), item.chain);
    s.amount = item.amountIn;
    resetQuote();
    render();
    scheduleAuto();
  }

  async function pick(side: 'from' | 'to', info: TokenInfo, chain: ChainId = s.chain): Promise<void> {
    if (chain !== s.chain) {
      s.chain = chain;
      s.from = null;
      s.to = null;
    }
    // The token list is not trusted for decimals: ask the chain itself before any amount is built.
    const checked = await describeToken(chain, info);
    if (!checked) {
      s.error = `${info.symbol} could not be read on-chain, so it cannot be swapped.`;
      return render();
    }
    picked.set(checked.mint, checked);
    s[side] = checked;
    s.picker = null;
    if (!s.slippageTouched) s.slippageBps = s.marketSlippage?.bps ?? defaultSlippageBps(false);
    resetQuote();
    if (side === 'to') void loadSafety(chain, checked.mint);
    render();
    scheduleAuto();
  }

  /** Assesses the token being bought, in the page, against the chain. A slow answer for a token no longer chosen is dropped. */
  async function loadSafety(chain: ChainId, mint: string): Promise<void> {
    const key = `${chain}:${mint}`;
    if (mint === EVM_NATIVE_ADDRESS || mint === SOL_MINT) {
      s.safety = { key, loading: false, risk: null, acknowledged: false };
      return;
    }
    // A check the Markets list has already made for this token is reused, so both screens say the same thing.
    const known = riskMemory.get(chain, mint);
    if (known) {
      s.safety = { key, loading: false, risk: known.risk, acknowledged: false };
      return;
    }
    s.safety = { key, loading: true, risk: null, acknowledged: false };
    const risk = await (await liveEngine()).assessTokenSafety(chain, mint);
    riskMemory.set(chain, mint, risk);
    if (s.safety.key !== key) return;
    s.safety = { key, loading: false, risk, acknowledged: false };
    render();
  }

  /** The swap window is open over the page (review, in progress or the result). Any change to the swap closes it. */
  let sheetOpen = false;
  function resetQuote(): void {
    sheetOpen = false;
    s.seq++;
    s.stepByStep = false;
    if (evm.adapter) evm.adapter.allowBatch = true;
    s.phase = 'idle';
    s.quote = null;
    s.alternatives = [];
    s.failures = [];
    s.prepared = null;
    s.extraBlockers = [];
    s.sizeImpact = null;
    s.execution = null;
    s.error = null;
    s.notice = null;
  }

  /** The tokens every swap starts from: the network's coin and its stablecoins, real contracts, one row per symbol (Polygon lists two USDC contracts; the later, native one is kept). */
  function essentialTokens(chain: ChainId): { coin: TokenInfo; stables: TokenInfo[] } {
    if (isEvm(chain)) {
      const coin: TokenInfo = { mint: EVM_NATIVE_ADDRESS, symbol: CHAINS[chain].nativeSymbol, name: `${CHAINS[chain].name} native coin`, decimals: CHAINS[chain].nativeDecimals, icon: null, verified: true };
      const bySymbol = new Map<string, TokenInfo>();
      for (const h of HUB_TOKENS[chain] ?? []) if (h.address !== (WRAPPED_NATIVE as Record<string, string | undefined>)[chain]) bySymbol.set(h.symbol, { mint: h.address, symbol: h.symbol, name: h.symbol, decimals: h.decimals, icon: null, verified: true });
      // USDC first, then USDT, then any other (Robinhood lists only USDG).
      const rank = (t: TokenInfo): number => (t.symbol === 'USDC' ? 0 : t.symbol === 'USDT' ? 1 : 2);
      const stables = [...bySymbol.values()].sort((a, b) => rank(a) - rank(b));
      return { coin, stables };
    }
    const known = (symbol: string): TokenInfo => {
      const k = KNOWN_TOKENS.find((t) => t.symbol === symbol)!;
      return { mint: k.mint, symbol: k.symbol, name: k.symbol, decimals: k.decimals, icon: null, verified: true };
    };
    return { coin: known('SOL'), stables: [known('USDC'), known('USDT')] };
  }

  /** The most-traded tokens of the network from Aretia's own index, kept five minutes, so the picker offers more than the essentials. */
  const popular = new Map<string, { at: number; tokens: TokenInfo[] }>();
  let popularLoading = '';
  /** Networks whose last attempt to read the popular tokens found nothing (the picker then says so, and asks again after a minute). */
  const popularFailed = new Set<string>();
  function loadPopular(): void {
    const chain = s.chain;
    const hit = popular.get(chain);
    if ((hit && Date.now() - hit.at < 300_000) || popularLoading === chain) return;
    popularLoading = chain;
    const req = { kind: 'top', chain, window: 'h24', page: 1, size: 50, minLiquidityUsd: 50_000 } as const;
    void (async () => {
      // The index first (asked twice: one busy answer is common), then the market feed Markets falls back on; a list read earlier is kept when both fail.
      let rows: MarketRow[] | null = null;
      if (indexCovers(chain)) {
        rows = (await fetchIndexPage(req))?.rows ?? null;
        if (!rows?.length) {
          await new Promise((r) => setTimeout(r, 500));
          rows = (await fetchIndexPage(req))?.rows ?? null;
        }
      }
      if (!rows?.length) rows = await fetchNativeList('top', chain, 'h24', Date.now(), undefined, 1).catch(() => null);
      if (rows?.length) {
        popularFailed.delete(chain);
        popular.set(chain, { at: Date.now(), tokens: rows.slice(0, 50).map((r) => ({ mint: r.address, symbol: r.symbol, name: r.name, decimals: r.decimals ?? 0, icon: r.icon, verified: null })) });
      } else {
        popularFailed.add(chain);
        // Asked again in a minute, with whatever was read before kept meanwhile.
        popular.set(chain, { at: Date.now() - 240_000, tokens: hit?.tokens ?? [] });
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        popularLoading = '';
        if (s.picker && s.chain === chain) renderPicker();
      });
  }

  function quickTokens(): TokenInfo[] {
    const { coin, stables } = essentialTokens(s.chain);
    const out: TokenInfo[] = [];
    const seen = new Set<string>();
    const add = (t: TokenInfo): void => {
      const key = t.mint.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(t);
    };
    add(coin);
    for (const t of stables) add(t);
    if (!isEvm(s.chain)) {
      for (const h of host.getHoldings() ?? []) if (h.decimals !== null) add({ mint: h.mint, symbol: h.symbol, name: h.name, decimals: h.decimals, icon: h.icon, verified: null });
      for (const k of KNOWN_TOKENS) add({ mint: k.mint, symbol: k.symbol, name: k.symbol, decimals: k.decimals, icon: null, verified: true });
    }
    // Then the most-traded tokens of the index. A token that borrows the name of a coin or stablecoin listed above is left out of this list (it can still
    // be found by address): the picker must never put a look-alike of USDC beside the real one.
    const taken = new Set(out.map((t) => t.symbol.toUpperCase()));
    for (const t of popular.get(s.chain)?.tokens ?? []) if (!taken.has(t.symbol.toUpperCase())) add(t);
    return out;
  }

  /** The network's coin to pay and a stablecoin to receive, chosen for a fresh Swap page (nothing already chosen is changed). */
  let defaulting = false;
  async function applyDefaultPair(): Promise<void> {
    if (defaulting || activeTab !== 'swap' || s.from || s.to || s.picker) return;
    defaulting = true;
    const chain = s.chain;
    try {
      const { coin: native, stables } = essentialTokens(chain);
      // USDC pays first on every network (owner 2026-12-18); the network's coin is what it buys.
      const usdc = stables.find((t) => t.symbol.toUpperCase() === 'USDC');
      const coin = usdc ?? native;
      if (usdc) stables.splice(0, stables.length, native);
      // A fresh page must not open on an error: if a default token cannot be read from the chain just now, the page stays as it was and nothing is said.
      const before = s.error;
      if (!s.from) await pick('from', coin, chain);
      if (s.chain === chain && !s.to && stables[0]) await pick('to', stables[0], chain);
      if (s.error !== before && (!s.from || !s.to)) {
        s.error = before;
        render();
      }
    } finally {
      defaulting = false;
    }
  }

  async function searchFor(query: string): Promise<TokenInfo[]> {
    if (!isEvm(s.chain)) {
      const found = await searchTokens(query).catch(() => [] as TokenInfo[]);
      if (found.length > 0) return found;
      // Jupiter has not indexed a brand-new token yet: a pasted mint is read from the chain instead.
      const onChain = (await lookupAddress(query)).filter((h) => h.chain === 'solana' && h.decimals !== null);
      return onChain.map((h) => ({ mint: h.address, symbol: h.symbol, name: h.name, decimals: h.decimals!, icon: null, verified: null }));
    }
    const ref = normalizeTokenRef(s.chain, query.trim());
    if (ref) {
      const facts = await readErc20(publicRead(s.chain), ref.address);
      return facts ? [{ mint: ref.address, symbol: facts.symbol, name: facts.name, decimals: facts.decimals, icon: null, verified: null }] : [];
    }
    const res = await fetch(`/api/swings-tokens?q=${encodeURIComponent(query.trim())}`);
    const body = (await res.json().catch(() => null)) as { results?: { record: TokenRecord }[] } | null;
    return (body?.results ?? [])
      .filter((r) => r.record.ref.chain === s.chain)
      .map((r) => ({ mint: r.record.ref.address, symbol: r.record.symbol, name: r.record.name, decimals: r.record.decimals, icon: r.record.logo, verified: r.record.verified }));
  }

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  function onSearchInput(query: string): void {
    if (!s.picker) return;
    s.picker.query = query;
    clearTimeout(searchTimer);
    if (query.trim().length < 2) {
      s.picker.results = [];
      s.picker.loading = false;
      return renderPicker();
    }
    s.picker.loading = true;
    renderPicker();
    searchTimer = setTimeout(async () => {
      const mine = s.picker;
      if (!mine || mine.query !== query) return;
      try {
        const results = await searchFor(query);
        if (s.picker === mine && mine.query === query) mine.results = results;
      } catch {
        if (s.picker === mine) mine.results = [];
      }
      if (s.picker === mine) {
        mine.loading = false;
        renderPicker();
      }
    }, 300);
  }

  // ------------------------------------------------------------------ actions

  const rawAmount = (): bigint | null => {
    if (!s.from) return null;
    const raw = toSmallestUnit(s.amount.trim(), s.from.decimals);
    return raw === null || BigInt(raw) <= 0n ? null : BigInt(raw);
  };

  function balanceProblem(amountIn: bigint): string | null {
    if (isEvm(s.chain)) return null; // checked against the chain when the quote is requested
    const held = (host.getHoldings() ?? []).find((h) => h.mint === s.from?.mint);
    if (!held?.raw) return null; // unknown here; the simulation will catch a real shortfall
    return BigInt(held.raw.split('.')[0]!) < amountIn ? 'Insufficient balance' : null;
  }

  /**
   * The price on the review screen is locked: it is not read again while the person looks at it, and Swap sends that same checked
   * transaction. The minimum received in it still protects against a move before it lands. Only a transaction older than this is
   * rebuilt first, because a Solana transaction stops being accepted about a minute after it is made.
   */
  const LOCK_MS = 50_000;
  let swapBusy = false;
  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  let detailsOpen = false;
  /** True while the card knows the person has nothing to pay with: the main button says "Insufficient balance" (owner 2026-12-21). */
  let shortOfMoney = false;

  /** What is held of the token being paid, in its smallest unit, or null while it is not known yet. */
  function currentBalance(): bigint | null {
    if (!s.from) return null;
    if (!isEvm(s.chain)) {
      // The wallet page's own list is used when it is already there; otherwise the one balance on screen is read by itself.
      const held = (host.getHoldings() ?? []).find((h) => h.mint === s.from!.mint);
      if (held?.raw) return BigInt(held.raw.split('.')[0]!);
      const owner = host.getAddress();
      return owner && s.balance.key === `solana:${owner}:${s.from.mint}` ? s.balance.raw : null;
    }
    const address = accountFor(s.chain);
    return address && s.balance.key === `${s.chain}:${address}:${s.from.mint}` ? s.balance.raw : null;
  }

  /**
   * The Solana balance of the token being paid, read on its own: one call, not the whole-wallet scan the dashboard does (which
   * also looks up names and prices, and can take many seconds). A token the wallet has no account for reads as zero.
   */
  /** Buy or Sell in plain trading words: spending a stablecoin (or the network's coin) on something else is a buy of it; the other way, a sale. */
  function side(): { word: 'Buy' | 'Sell'; symbol: string } {
    const rank = (sym: string | undefined): number => (!sym ? 0 : /^(USDC|USDT|USDC\.E|DAI|USD1|PYUSD|FDUSD|USDS)$/i.test(sym) ? 2 : /^(W?SOL|W?ETH|W?BNB|W?POL|MATIC)$/i.test(sym) ? 1 : 0);
    const from = s.from?.symbol;
    const to = s.to?.symbol;
    // On a token page the Buy / Sell buttons decide.
    if (swapEmbedded && embedToken) return embedSide === 'sell' ? { word: 'Sell', symbol: from ?? '' } : { word: 'Buy', symbol: to ?? '' };
    return rank(to) > rank(from) ? { word: 'Sell', symbol: from ?? '' } : { word: 'Buy', symbol: to ?? '' };
  }

  function loadSolanaBalance(): void {
    const owner = host.getAddress();
    const from = s.from;
    if (!owner || !from) return;
    // SOL pays the network fee of every Solana trade, whatever is being spent. A wallet with none cannot trade at all
    // (Solana answers "InvalidAccountForFee"), so it is read once per wallet and said before anything is reviewed.
    if (s.gas.owner !== owner) {
      s.gas = { owner, lamports: null };
      void rpcCall<{ value: number }>('getBalance', [owner])
        .then((r) => {
          if (s.gas.owner !== owner) return;
          s.gas.lamports = BigInt(r.value);
          render();
          if (s.gas.lamports < SOLANA_GAS_MIN_LAMPORTS) void sponsorTerms().then(() => render());
        })
        .catch(() => undefined);
    }
    if ((host.getHoldings() ?? []).some((h) => h.mint === from.mint && h.raw)) return;
    const key = `solana:${owner}:${from.mint}`;
    if (s.balance.key === key) return;
    s.balance = { key, raw: null };
    const read = from.mint === SOL_MINT
      ? rpcCall<{ value: number }>('getBalance', [owner]).then((r) => BigInt(r.value))
      : rpcCall<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>('getTokenAccountsByOwner', [owner, { mint: from.mint }, { encoding: 'jsonParsed' }]).then((r) =>
          r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n),
        );
    void read
      .then((raw) => {
        if (s.balance.key !== key) return;
        s.balance.raw = raw;
        render();
      })
      // Not read: leave it unknown and ask again the next time the screen is drawn.
      .catch(() => {
        if (s.balance.key === key) s.balance = { key: '', raw: null };
      });
  }

  /** Reads an EVM balance once for the wallet and token on screen, then redraws so the 10% / 50% / Max buttons can use it. */
  function loadBalance(): void {
    if (!isEvm(s.chain)) return loadSolanaBalance();
    const address = accountFor(s.chain);
    if (!address || !s.from) return;
    const key = `${s.chain}:${address}:${s.from.mint}`;
    if (s.balance.key === key) return;
    s.balance = { key, raw: null };
    const chain = s.chain;
    void readBalance(publicRead(chain), address, s.from.mint)
      .then((raw) => {
        if (s.balance.key !== key) return;
        s.balance.raw = raw;
        render();
      })
      // Not read: leave it unknown (the buttons stay off) and ask again the next time the screen is drawn.
      .catch(() => {
        if (s.balance.key === key) s.balance = { key: '', raw: null };
      });
  }

  /** 10%, 50% or Max of what is held goes into the amount box, and the price follows by itself. */
  function useShare(share: Share): void {
    const bal = currentBalance();
    const from = s.from;
    if (!from || bal === null) return;
    const native = from.mint === EVM_NATIVE_ADDRESS || from.mint === SOL_MINT;
    const exact = shareOfBalance(bal, share, native ? { cushion: cushionUnits(FEE_CUSHION[s.chain], from.decimals) } : null);
    // Rounded down to 8 places so the box shows a number a person can read, never a figure above what was meant.
    const step = 10n ** BigInt(Math.max(0, from.decimals - 8));
    const raw = (exact / step) * step;
    s.amount = raw > 0n ? fromSmallestUnit(raw, from.decimals) : '';
    resetQuote();
    // Nothing to fill in is said, not left silent: the whole balance is within the little kept back for the network fee.
    s.notice = raw > 0n || !native || bal <= 0n ? null : `Your ${from.symbol} balance is no more than the ${FEE_CUSHION[s.chain]} ${from.symbol} kept back for the network fee, so there is nothing to swap. Add some ${from.symbol} first.`;
    render();
    scheduleAuto();
  }

  /** Starts reading the price shortly after the person stops changing something, so nobody has to ask for one. */
  /** When the person last changed the trade: its price is renewed more often while they are still at it. */
  let touchedAt = 0;
  function scheduleAuto(): void {
    touchedAt = Date.now();
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      autoTimer = undefined;
      if (s.from && s.to && s.from.mint !== s.to.mint && rawAmount() !== null && accountFor(s.chain) && s.phase === 'idle' && !s.error) void getQuote();
    }, 450);
  }

  /**
   * Reads the best price and checks the transaction for it, so the Swap button is ready the moment it is wanted.
   * `silent` keeps what is on screen until the new price is ready, and drops a failure without a word: a quiet refresh
   * must never blank the screen or show an error for a price nobody asked about.
   */
  async function getQuote(silent = false): Promise<void> {
    const address = accountFor(s.chain);
    const amountIn = rawAmount();
    if (!address || !s.from || !s.to || amountIn === null || s.from.mint === s.to.mint) return;
    const mySeq = ++s.seq;
    if (!silent || !s.quote) {
      s.phase = 'quoting';
      s.error = null;
      s.prepared = null;
      s.execution = null;
      s.extraBlockers = [];
      render();
    }
    try {
      const chain = s.chain;
      if (isEvm(chain)) {
        // The wallet may have changed account since connecting; quote for the one that would sign.
        const current = await evm.refreshAccount();
        if (current !== address) throw new SwingsError('invalid', 'The connected account changed. Reconnect your wallet.');
        const balance = await readBalance(publicRead(chain), address, s.from.mint);
        if (balance < amountIn) throw new SwingsError('invalid', `You hold less ${s.from.symbol} than that on ${CHAINS[chain].name}.`);
      }
      const search = await (await getRouter()).findRoutes({
        chain,
        from: { chain, address: s.from.mint },
        to: { chain, address: s.to.mint },
        amountIn,
        slippageBps: s.slippageBps,
        account: { chain, address },
        ...(s.protect === true && canProtect() ? { execution: { protect: true } } : {}),
      });
      if (mySeq !== s.seq) return;
      // Protected sending only exists on Aretia's own Solana routes. Other providers' routes would go the normal way,
      // so while it is on they are not offered at all: it must never look protected when it is not.
      const protectedOnly = s.protect === true && canProtect();
      // Aretia Router is used whenever it has a route; Jupiter and 0x only as a backup.
      const routes = AretiaRouter.preferOwn(protectedOnly ? search.routes.filter((r) => r.providerId === 'aretia-sol') : search.routes);
      let best = routes[0];
      // Not chosen by hand: a trade bots are likely to target goes privately by itself, when it is on Aretia's own route.
      if (best && s.protect === null && best.providerId === 'aretia-sol' && canProtect() && wantsPrivate(s.slippageBps, best.priceImpactBps)) best = { ...best, request: { ...best.request, execution: { protect: true } } };
      if (!best) {
        if (silent && s.quote) return;
        s.failures = search.failures.map((f) => ({ text: `${providerLabel(f.providerId)}: ${f.message}`, answered: f.answered === true }));
        s.phase = 'idle';
        // The provider's own reason comes first: "try a different token" is wrong advice when the real problem is, say, too little SOL.
        s.error = protectedOnly && search.routes.length > 0 ? 'Protected sending is only available on Aretia Router routes, and none was found for this swap. Turn protected sending off to use the other routes.' : explainNoRoute(search.failures, providerLabel, search.rejected);
        return render();
      }
      s.failures = search.failures.map((f) => ({ text: `${providerLabel(f.providerId)}: ${f.message}`, answered: f.answered === true }));
      // A quiet refresh keeps the old price and its checked transaction on screen, and swaps both for the new pair at once,
      // so a click can never meet a price whose transaction is not ready.
      if (!silent || !s.quote) {
        s.quote = best;
        s.alternatives = routes.slice(1);
        s.quotedAt = Date.now();
      }
      if (best.providerId === 'jupiter') {
        // Jupiter's own figure is unreliable for thin tokens, so the page measures it against a smaller trade.
        void fetchSizeImpact(s.from.mint, s.to.mint, best.raw as JupiterQuote)
          .then((impact) => {
            if (mySeq === s.seq) {
              s.sizeImpact = impact;
              render();
            }
          })
          .catch(() => undefined);
      } else {
        // Aretia's own router measures it itself while pricing the route.
        s.sizeImpact = best.priceImpactBps === null ? null : best.priceImpactBps / 10_000;
      }
      await prepareQuote(mySeq, best, silent, routes.slice(1));
    } catch (e) {
      if (mySeq !== s.seq) return;
      if (silent && s.quote) return;
      s.phase = 'idle';
      s.error = e instanceof SwingsError ? e.message : 'The quote could not be fetched. Try again in a moment.';
      render();
    }
  }

  /** Private sending is possible: Solana, switched on, and enough SOL to pay its own fee (a gas-free trade goes out through Aretia's fee payer). */
  const canProtect = (): boolean => s.chain === 'solana' && runtime.protectedSubmit === true && s.gas.lamports !== null && s.gas.lamports >= SOLANA_GAS_MIN_LAMPORTS;
  const isPrivate = (q: Quote): boolean => q.providerId === 'aretia-sol' && q.request.execution?.protect === true;

  /** Builds and checks the transaction for a price already read, so a click on Swap goes straight to the wallet. */
  async function prepareQuote(mySeq: number, quote: Quote, silent: boolean, alternatives: Quote[] = s.alternatives): Promise<void> {
    if (!silent) {
      s.phase = 'preparing';
      s.error = null;
      render();
    }
    try {
      // The gas balance is read while the transaction is built, not after it: one wait instead of two.
      const wantsGas = isEvm(quote.request.chain) && !!s.from;
      const [prepared, native] = await Promise.all([
        getRouter().then((r) => r.buildTransaction(quote)),
        wantsGas ? readBalance(publicRead(quote.request.chain), quote.request.account.address, EVM_NATIVE_ADDRESS) : Promise.resolve(0n),
      ]);
      if (mySeq !== s.seq) return;
      s.extraBlockers = [];
      if (wantsGas && s.from) {
        const problem = evmGasProblem({ nativeBalance: native, networkFee: quote.costs.network?.amount ?? null, sellsNative: s.from.mint === EVM_NATIVE_ADDRESS, amountIn: quote.inAmount, nativeSymbol: CHAINS[quote.request.chain].nativeSymbol });
        if (problem) s.extraBlockers.push(problem);
        s.gasOffer = null;
        // No ETH on Base and paying with USDC: offer the buy without ETH when the server has it switched on.
        if (problem && quote.request.chain === 'base' && s.to) {
          const toMint = s.to.mint;
          const amount = quote.inAmount;
          void import('./walletGasBuy').then(async (g) => {
            if (s.from?.mint.toLowerCase() !== g.BASE_USDC) return;
            const swap = g.gasFreeSwap(prepared.payload, toMint);
            const t = swap ? await g.gasBuyTerms() : null;
            if (!swap || !t || mySeq !== s.seq || BigInt(t.fee) >= amount) return;
            s.gasOffer = { swap, fee: BigInt(t.fee), amount, busy: false, note: '' };
            render();
          });
        }
      }
      // The price is locked from here: the checked transaction stays good to sign for LOCK_MS, whatever the provider's own
      // shorter quote life, because its minimum received still guards the person on-chain.
      quote.expiresAt = Math.max(quote.expiresAt, Date.now() + LOCK_MS);
      s.quote = quote;
      s.alternatives = alternatives;
      s.quotedAt = Date.now();
      s.prepared = prepared;
      s.preparedAt = Date.now();
      s.error = null;
      s.phase = 'review';
    } catch (e) {
      if (mySeq !== s.seq) return;
      if (silent && s.prepared) return;
      // Private sending was Aretia's choice and this route could not be built with it: built the normal way, and the screen says so.
      if (s.protect === null && isPrivate(quote)) {
        const plain: Quote = { ...quote, request: { ...quote.request, execution: undefined } };
        s.quote = plain;
        return prepareQuote(mySeq, plain, silent, alternatives);
      }
      // The route could not be built: the next one is tried at once when it pays no less, so the person never has to pick a
      // backup by hand. A route that pays less is still only offered, never used automatically.
      const next = alternatives[0];
      if (!silent && next && AretiaRouter.degradationBps(quote, next) === 0) {
        s.quote = next;
        s.alternatives = alternatives.slice(1);
        return prepareQuote(mySeq, next, false, alternatives.slice(1));
      }
      s.phase = 'quoted';
      // An unexpected failure is no longer thrown away: it goes to the console (the app's log on a phone) and, in short, under
      // Details, so a failed swap can be diagnosed.
      const why = e instanceof Error ? e.message : String(e);
      if (!(e instanceof SwingsError)) console.error('[aretia-swap] prepare failed', quote.providerId, e);
      s.error = e instanceof SwingsError ? e.message : 'The swap could not be prepared. Nothing was sent.';
      s.failures = [...s.failures.filter((f) => !f.text.startsWith('Preparing: ')), { text: `Preparing: ${providerLabel(quote.providerId)} could not build the swap (${why.slice(0, 160)}).`, answered: true }];
    }
    render();
  }

  /** Prepares the route on screen again (used when another route is chosen). */
  async function review(): Promise<void> {
    if (s.quote) await prepareQuote(s.seq, s.quote, false);
  }

  /**
   * The one button: if the price and the checked transaction are fresh it goes straight to the wallet; if they are older
   * than a few seconds they are read again first, quietly, and the wallet is asked with the new price. Nobody is made to
   * ask for a new quote, and the minimum received still protects against a move in the last moments.
   */
  async function swapNow(): Promise<void> {
    if (swapBusy) return;
    swapBusy = true;
    swapPressedAt = Date.now();
    timingNote = '';
    try {
      const stale = !s.quote || !s.prepared || Date.now() - s.preparedAt > LOCK_MS;
      const shown = s.quote;
      if (stale) await getQuote(true);
      // A refreshed quote is signed straight away only when it is the same route and no worse than what was on screen.
      const drift = stale && shown && s.quote && s.quote !== shown ? AretiaRouter.refreshDrift(shown, s.quote) : null;
      if (drift) {
        s.notice = `${drift} Nothing was sent. Check the new figures, then confirm again.`;
        return render();
      }
      if (s.phase === 'review' && s.prepared?.simulation.ok === true && s.extraBlockers.length === 0 && !safetyNeedsAck()) await confirm();
    } finally {
      swapBusy = false;
    }
  }

  // Speed (owner 2026-12-19): while a ready swap is on screen, its price and checked transaction are renewed quietly before they go
  // stale, so pressing the button goes straight to the wallet instead of fetching and building again first.
  // On Solana, where a token can move in seconds, every 15 s for the first two minutes, so the order goes out at a price that still holds.
  const renewAfter = (): number => (s.chain === 'solana' && Date.now() - touchedAt < 120_000 ? 15_000 : LOCK_MS - 15_000);
  setInterval(() => {
    if (swapBusy || document.hidden || s.phase !== 'review' || !s.prepared) return;
    if (Date.now() - s.preparedAt > renewAfter()) void getQuote(true);
  }, 5_000);
  // Renewal pauses while the tab is hidden; coming back to a ready swap renews it at once, so the first press after switching back
  // does not wait for a fresh price and build.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || swapBusy || s.phase !== 'review' || !s.prepared) return;
    if (Date.now() - s.preparedAt > LOCK_MS - 15_000) void getQuote(true);
  });

  /** The coin a gas-free Solana trade pays its network fee back in (sponsor.ts), or null when the wallet pays the fee itself in SOL. */
  function gasFreeFeeCoin(): { symbol: string } | null {
    const t = knownSponsorTerms();
    if (!t || isEvm(s.chain) || s.gas.lamports === null || s.gas.lamports >= SOLANA_GAS_MIN_LAMPORTS) return null;
    if (s.from && t.mints.includes(s.from.mint)) return s.from;
    if (s.to && (t.mints.includes(s.to.mint) || (s.to.symbol === 'SOL' && t.lamports && s.from?.symbol !== 'SOL'))) return s.to;
    return null;
  }

  function record(execution: SwapExecution, quote: Quote): void {
    if (!s.from || !s.to) return;
    const item: HistoryItem = {
      id: execution.id,
      at: execution.startedAt,
      account: quote.request.account.address,
      chain: quote.request.chain,
      provider: quote.providerId,
      fromSymbol: s.from.symbol,
      toSymbol: s.to.symbol,
      amountIn: fromSmallestUnit(quote.inAmount, s.from.decimals),
      expectedOut: fromSmallestUnit(quote.expectedOut, s.to.decimals),
      txId: execution.txId ?? null,
      status: execution.status,
      fromAddress: s.from.mint,
      toAddress: s.to.mint,
    };
    history.save(item);
    pushTrades();
    void import('./siteBeacon').then((m) => m.trackSwap({ id: execution.id, chain: item.chain, from: item.fromSymbol, to: item.toSymbol, wallet: host.getWalletName(), status: execution.status })).catch(() => undefined);
  }

  // Time from pressing Swap to the end, with the seconds spent in the wallet counted apart: those belong to the person.
  let swapPressedAt = 0;
  let timingNote = '';
  const seconds = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))} s`;

  async function confirm(): Promise<void> {
    if (!s.quote || !s.prepared || s.extraBlockers.length > 0) return;
    if (!swapPressedAt) swapPressedAt = Date.now();
    const quote = s.quote;
    // A quiet renewal still under way must not replace the order being signed.
    s.seq++;
    s.phase = 'signing';
    s.error = null;
    s.notice = null;
    render();
    try {
      const walletFrom = Date.now();
      let execution = await (await getRouter()).executeRoute(s.prepared, quote, { quoteId: quote.id, confirmed: true });
      const walletMs = Date.now() - walletFrom;
      s.execution = execution;
      if (execution.status === 'rejected') {
        s.phase = 'review';
        s.notice = 'You declined in your wallet. Nothing was sent.';
        return render();
      }
      if (execution.notSent) {
        // The wallet gave up before anything reached the network: nothing was spent, nothing is recorded, and the same swap can be tried again.
        s.execution = null;
        s.phase = 'review';
        s.error = null;
        s.notice = `${execution.error ?? 'Your wallet did not send this.'} You can try again, or send it one step at a time: your wallet then asks you to confirm the approval, then the swap. The Aretia fee is always inside the swap itself.`;
        s.stepByStep = isEvm(quote.request.chain) && !!evm.adapter;
        return render();
      }
      record(execution, quote);
      if (execution.status === 'failed') {
        s.phase = 'done';
        s.error = execution.error ?? 'The swap could not be sent.';
        return render();
      }
      s.phase = 'tracking';
      render();
      execution = await (await getRouter()).trackExecution(execution);
      s.execution = execution;
      record(execution, quote);
      s.phase = 'done';
      if (execution.status === 'confirmed') swapConfirmed(quote.request.chain, execution.txId);
      if (execution.status === 'confirmed' && swapPressedAt) {
        const total = Date.now() - swapPressedAt;
        timingNote = `Whole swap ${seconds(total)}, of which ${seconds(walletMs)} in your wallet.`;
        trackSwapTime({ chain: quote.request.chain, totalMs: total, walletMs });
      }
      swapPressedAt = 0;
      // What is held has changed: read it again for the percentage buttons.
      s.balance = { key: '', raw: null };
      render();
      void host.refresh();
    } catch (e) {
      s.phase = 'review';
      s.error = e instanceof SwingsError ? e.message : 'The swap could not be sent. Check your wallet activity before trying again.';
      render();
    }
  }

  // ------------------------------------------------------------------ swap panel

  // Real token pictures: what the screen already knows, else one lookup per token, then a quiet redraw.
  const logoOf = (chain: ChainId, t: TokenInfo | null | undefined): string | null => (t ? (t.icon ?? cachedLogo(chain, t.mint)) : null);
  let logoTimer: ReturnType<typeof setTimeout> | undefined;
  function wantLogos(chain: ChainId, tokens: (TokenInfo | null | undefined)[]): void {
    const missing = tokens.filter((t): t is TokenInfo => !!t && !logoOf(chain, t)).map((t) => t.mint);
    if (missing.length === 0) return;
    void ensureLogos(chain, missing).then((gotAny) => {
      if (!gotAny) return;
      clearTimeout(logoTimer);
      logoTimer = setTimeout(() => (s.picker ? renderPicker() : render()), 150);
    });
  }

  /** What the dashboard says is held on every network (walletApp publishes it), as rows for payWith.ts. */
  function heldRows(): HeldRow[] {
    const h = (window as unknown as { AretiaHoldings?: { rows: (HeldRow & { name: string; icon: string | null })[] } }).AretiaHoldings;
    return h?.rows ?? [];
  }
  /** Networks and buys the card has already switched what to pay with for, so a person's own choice afterwards is kept. */
  const autoPaid = new Set<string>();
  /** "Pay with: Your balance $10.99": nothing on this network in the chosen token, so Aretia picks what is held here instead. */
  function autoPayWith(): boolean {
    const key = `${s.chain}:${s.to?.mint ?? ''}`;
    if (autoPaid.has(key)) return false;
    const best = bestPayWith(heldRows(), s.chain, s.to?.mint ?? null);
    if (!best || best.decimals === null) return false;
    const mint = best.address ?? (s.chain === 'solana' ? SOL_MINT : EVM_NATIVE_ADDRESS);
    if (s.from && s.from.mint.toLowerCase() === mint.toLowerCase()) return false;
    autoPaid.add(key);
    const held = heldRows().find((r) => r === best) as (HeldRow & { name?: string; icon?: string | null }) | undefined;
    void pick('from', { mint, symbol: best.symbol, name: held?.name ?? best.symbol, decimals: best.decimals, icon: held?.icon ?? null, verified: true });
    return true;
  }
  // Money that arrives while the card says there is none (a deposit) turns it into the Buy box by itself, with the token still chosen.
  let emptyTotal = -1;
  /** The box was drawn before the balances were read: the first reading draws it again, whatever it finds. */
  const UNREAD = -2;
  let depositUntil = 0;
  // Add funds in the Assets menu: the balances are read again every 10 s for a while, so money that arrives turns the box into a Buy.
  document.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.closest?.('.nav-balance__deposit')) depositUntil = Date.now() + 10 * 60_000;
  });
  window.setInterval(() => {
    if (Date.now() < depositUntil && !document.hidden && swapPanel.querySelector('.wapp__swap-empty')) window.dispatchEvent(new Event('aretia:holdings-refresh'));
  }, 10_000);
  window.addEventListener('aretia:holdings', () => {
    if (swapPanel.isConnected && swapPanel.querySelector('.wapp__swap-empty') && s.phase === 'idle') {
      const total = totalOf(heldRows());
      const grew = emptyTotal === UNREAD || (emptyTotal >= 0 && total > emptyTotal + 0.01);
      emptyTotal = total;
      if (grew) {
        s.balance = { key: '', raw: null };
        return render();
      }
    } else emptyTotal = -1;
    if (s.from && currentBalance() === 0n && autoPayWith()) return;
  });

  /** Shown only after the server said it can pay network fees (asked once). */
  let crossOn = false;
  /** True once the server has answered (yes or no), so the token page knows whether the one-step panel could still appear. */
  let crossKnown = false;
  /** When the card was last put on a token page, and the redraw that ends its wait (see markDeciding). */
  let embedAt = 0;
  /** The token whose page the card is on ('' when it is not on one). */
  let embedMint = '';
  /** The token of the page the card is on, and which side the page's Buy / Sell buttons chose. */
  let embedToken = '';
  let embedSide: 'buy' | 'sell' = 'buy';
  /**
   * Buying a token on its own page with a dollar coin on the same network: the card looks like the one-step panel (owner 2026-12-18),
   * an amount in dollars, what it buys, one button. The paying coin, the switch and the receive box are left out.
   */
  function simpleBuy(): boolean {
    if (!embedMint || !s.from || !s.to || s.to.mint.toLowerCase() !== embedMint.toLowerCase()) return false;
    const from = s.from.mint.toLowerCase();
    return essentialTokens(s.chain).stables.some((t) => t.mint.toLowerCase() === from);
  }
  let decideTimer: ReturnType<typeof setTimeout> | undefined;
  const DECIDE_MS = 4_000;
  void crossBuyAvailable()
    .then((on) => {
      crossOn = on;
    })
    .catch(() => undefined)
    .finally(() => {
      crossKnown = true;
      render();
    });
  /** Signs a Solana transaction in the connected wallet, or undefined when there is none. */
  const solanaSigner = (): ((tx: unknown) => Promise<unknown>) | undefined =>
    (window as unknown as { AretiaWallet?: { getWalletContextState(): { signTransaction?: (tx: unknown) => Promise<unknown> } } }).AretiaWallet?.getWalletContextState().signTransaction;
  /** A buy on Solana with Solana money through Aretia's own router, for the part of a joined buy that is there. */
  async function solanaPart(account: string, to: TokenInfo, mint: string, units: bigint): Promise<LocalOrder> {
    const router = await getRouter();
    const price = async (): Promise<{ quote: Quote; prepared: PreparedSwap }> => {
      const search = await router.findRoutes({ chain: 'solana', from: { chain: 'solana', address: mint }, to: { chain: 'solana', address: to.mint }, amountIn: units, slippageBps: s.slippageBps, account: { chain: 'solana', address: account } });
      const quote = AretiaRouter.preferOwn(search.routes)[0];
      if (!quote) throw new Error(explainNoRoute(search.failures, providerLabel, search.rejected));
      const prepared = await router.buildTransaction(quote);
      if (!prepared.simulation.ok) throw new Error('The part of this buy that is on Solana did not pass its check, so nothing was sent. Try a smaller amount.');
      return { quote, prepared };
    };
    const first = await price();
    const at = Date.now();
    return {
      out: first.quote.expectedOut,
      min: first.quote.minOut,
      costUsd: first.quote.priceImpactBps === null ? null : (Number(units) / 1e6) * (Math.max(0, first.quote.priceImpactBps) / 10_000 + 0.0058),
      send: async () => {
        const use = Date.now() - at > LOCK_MS ? await price() : first;
        if (use.quote.minOut < (first.quote.minOut * 99n) / 100n) return 'The price on Solana moved, so that part was not sent.';
        use.quote.expiresAt = Math.max(use.quote.expiresAt, Date.now() + LOCK_MS);
        const ex = await router.executeRoute(use.prepared, use.quote, { quoteId: use.quote.id, confirmed: true });
        if (ex.status === 'rejected') throw new Error('The part from Solana was cancelled.');
        if (ex.notSent) return ex.error ?? 'The part from Solana was not sent.';
        const end = ex.status === 'failed' ? ex : await router.trackExecution(ex);
        return end.status === 'confirmed' ? null : end.status === 'failed' ? 'The part from Solana did not go through. That money is still in your balance.' : 'The part from Solana is still on its way.';
      },
    };
  }
  /** What the token check says that the person should see before buying, for the one-box card (its second press is the acknowledgement). */
  function buyRisk(token: string): string | null {
    if (s.safety.key !== `${s.chain}:${token}`) return null;
    if (s.safety.loading) return 'Aretia is still checking this token.';
    const v = describeSafety(s.safety.risk);
    return v.needsAcknowledgement ? [v.headline, v.concerns[0]?.text].filter(Boolean).join(' ') : null;
  }
  /** The one Buy / Sell box over every dollar the person holds, or null when it cannot do this token. */
  function oneBox(held: HeldRow[], tok: TokenInfo | null, mode?: 'buy' | 'sell'): HTMLElement | null {
    const destId = s.chain === 'solana' ? 792703809 : (CHAINS[s.chain].evmChainId ?? 0);
    const solanaUser = host.getAddress() ?? '';
    if (!tok || !evm.account || !(s.chain === 'solana' ? !!solanaUser : [1, 56, 137, 8453, 4663].includes(destId))) return null;
    const sign = solanaUser ? solanaSigner() : undefined;
    return evmToSolanaPanel({
      held,
      destChainId: destId,
      destName: CHAINS[s.chain].name,
      mint: tok.mint,
      symbol: tok.symbol,
      decimals: tok.decimals,
      solanaUser,
      evmUser: evm.account,
      provider: evm.provider as unknown as Eip1193Request,
      silent: evm.walletName === EMAIL_WALLET_NAME,
      ...(mode ? { mode } : {}),
      ...(crossOn && sign ? { signSolana: sign } : {}),
      ...(s.chain === 'solana' && sign ? { local: (mint: string, units: bigint) => solanaPart(solanaUser, tok, mint, units) } : {}),
      risk: () => buyRisk(tok.mint),
    });
  }

  /** Under "You pay": what is held, and 10% / 50% / Max buttons for filling the amount in one tap. */
  /** Short notes under the card on a token page (owner 2026-12-18, as fomo does): which network the token is on and what that means, and a warning when it is unverified. */
  const NETWORK_NOTE: Partial<Record<ChainId, string>> = {
    solana: 'This token is on Solana: trades usually settle in seconds and network costs are tiny.',
    ethereum: 'This token is on Ethereum, where network costs are higher and trades can take longer. Those costs go to the network, not to Aretia.',
    bnb: 'This token is on BNB Chain: network costs are low and trades settle in seconds.',
    polygon: 'This token is on Polygon: network costs are very low and trades settle in seconds.',
    base: 'This token is on Base: network costs are very low and trades settle in seconds.',
  };
  function tokenNotes(): HTMLElement {
    const box = el('div', { class: 'wapp-tnotes' });
    const tip = NETWORK_NOTE[s.chain] ?? `This token is on ${CHAINS[s.chain].name}. Network costs go to the network, not to Aretia.`;
    box.append(el('div', { class: 'wapp-tnotes__row', attrs: { title: tip, tabindex: '0' } }, [el('span', { text: `${CHAINS[s.chain].name} token` }), el('span', { class: 'wapp-tnotes__i', text: 'i' }), el('span', { class: 'wapp-tnotes__tip', text: tip })]));
    const tok = [s.from, s.to].find((t) => t && t.mint.toLowerCase() === embedToken.toLowerCase());
    if (tok && tok.verified !== true) {
      const warn = 'Aretia has not verified this token. Check its address and links before you trade, and only use money you can afford to lose.';
      box.append(el('div', { class: 'wapp-tnotes__row wapp-tnotes__row--warn', attrs: { title: warn, tabindex: '0' } }, [el('span', { text: '⚠︎ Unverified token' }), el('span', { class: 'wapp-tnotes__i', text: 'i' }), el('span', { class: 'wapp-tnotes__tip', text: warn })]));
    }
    return box;
  }
  /** Buy / Sell above the card on a token page (owner 2026-12-18): switches which side the page's token is on. */
  function sideTabs(): HTMLElement {
    const tabs = el('div', { class: 'wapp-xbuy__tabs', attrs: { role: 'tablist' } });
    for (const m of ['buy', 'sell'] as const) {
      const b = el('button', { class: `wapp-xbuy__tab${embedSide === m ? ' is-on' : ''}`, text: m === 'buy' ? 'Buy' : 'Sell', attrs: { type: 'button', role: 'tab', 'aria-selected': String(embedSide === m) } });
      b.addEventListener('click', () => {
        if (embedSide === m) return;
        embedSide = m;
        const tokenPays = s.from?.mint.toLowerCase() === embedToken.toLowerCase();
        if ((m === 'sell') !== tokenPays) {
          const was = s.from;
          s.from = s.to;
          s.to = was;
        }
        embedMint = m === 'buy' ? embedToken : '';
        s.picker = null;
        s.amount = '';
        resetQuote();
        render();
      });
      tabs.append(b);
    }
    return tabs;
  }
  /** The trade box's outline while balances are read: same layout, nothing to press yet. */
  function loadingBox(selling: boolean): HTMLElement {
    const line = (k: string, v: string): HTMLElement => el('div', { class: 'wtb__bal' }, [el('span', { text: k }), el('span', { text: v })]);
    return el('div', { class: `wapp-xbuy wtb is-loading ${selling ? 'is-sell' : 'is-buy'}` }, [
      el('div', { class: 'wtb__head' }, [el('span', { text: 'Available balance' }), el('span', { class: 'wtb__have', text: '…' })]),
      el('div', { class: 'wapp-xbuy__amount wtb__field' }, [el('span', { class: 'wapp__sub', text: selling ? 'Quantity' : 'Value' })]),
      el('button', { class: 'wapp__btn wapp-xbuy__go wtb__go', text: 'Reading your balance…', attrs: { type: 'button', disabled: '' } }),
      el('div', { class: 'wtb__bals' }, [line('USD balance', '…')]),
    ]);
  }
  function shareRow(): HTMLElement {
    const row = el('div', { class: 'wapp__swap-quick' });
    shortOfMoney = false;
    if (!s.from) return row;
    const held = heldRows();
    const total = totalOf(held);
    const onPage = swapEmbedded && !!embedToken;
    const selling = onPage && embedSide === 'sell';
    // On a token page the card says only what it is about (owner 2026-12-18): no "Pay with: Your balance" total.
    if (held.length > 0 && !onPage) row.append(el('span', { class: 'wapp__swap-total', text: `Pay with: Your balance ${total.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}` }));
    // One Buy / Sell box on a token page (owner 2026-12-18), on every network where Relay can do it: USDC on this network or another
    // buys the token; the token sells for this network's USDC. Elsewhere, and where it cannot, the full card below.
    if (swapEmbedded) {
      const one = oneBox(held, embedMint ? (s.to && s.to.mint.toLowerCase() === embedMint.toLowerCase() ? s.to : null) : s.from, embedToken ? embedSide : undefined);
      if (one) {
        row.append(one);
        swapPanel.setAttribute('data-onebox', '');
        return row;
      }
    }
    loadBalance();
    const bal = currentBalance();
    // On a token page, while the wallet reconnects or the balance is read (a refresh), the new box's outline, never the old card.
    const reading = !evm.account || !(window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings;
    if (onPage && (bal === null || (s.chain !== 'solana' && reading))) {
      row.replaceChildren(loadingBox(selling));
      swapPanel.setAttribute('data-nothing', '');
      return row;
    }
    row.append(el('span', { class: 'wapp__sub', text: bal === null ? 'Reading your balance…' : `Balance ${shortAmount(fromSmallestUnit(bal, s.from.decimals))} ${s.from.symbol}` }));
    // Nothing to spend: say so plainly and offer the way to add some, instead of a row of switched-off buttons.
    // Selling a token you do not hold: one calm line and the way to buy it, never a buy of something else.
    // On a token page the Bybit layout below says it instead (owner 2026-12-22).
    if (selling && bal === 0n && onPage) row.append(el('p', { class: 'wtb__note is-bad wtb-card__none', text: `You don't own any ${s.from.symbol} yet. Switch to Buy to get some.` }));
    else if (selling && bal === 0n) {
      const sym = s.from.symbol;
      // Only the line (owner 2026-12-18): the Buy switch above is the way to buy; the Sell button and fee notes are hidden by the page's CSS.
      row.replaceChildren(el('div', { class: 'wapp__swap-empty wapp__swap-empty--calm' }, [el('span', { class: 'wapp__sub', text: `You don't own any ${sym} yet.` })]));
      swapPanel.setAttribute('data-nothing', '');
      return row;
    }
    // A few cents of a dollar coin is nothing to buy with: treated as empty, so the button says so (owner 2026-12-22).
    const dust = bal !== null && bal > 0n && /^(USDC|USDT|USDG)$/i.test(s.from.symbol) && Number(fromSmallestUnit(bal, s.from.decimals)) < 0.5;
    const empty = bal === 0n || dust;
    if (empty && !selling && autoPayWith()) return row;
    if (empty) {
      // The money is on other networks: one box over all of it, no coin of any network needed.
      const one = oneBox(held, s.to, swapEmbedded && embedToken ? embedSide : undefined);
      if (one) {
        row.append(one);
        swapPanel.setAttribute('data-onebox', '');
        return row;
      }
      const known = !!(window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings;
      // What was known when this was drawn: anything more that is read afterwards draws the box again (see 'aretia:holdings').
      emptyTotal = known ? totalOf(held) : UNREAD;
      shortOfMoney = known && crossKnown;
      // Like FOMO (owner 2026-12-22): only what there is to spend, and the main button says "Insufficient balance". No long note and no
      // Add money here: "Add funds" is in the Assets menu. Dollars on every network, not this network's balance alone.
      // On a token page the Bybit layout below shows it instead: Available balance, the slider, Insufficient balance (owner 2026-12-22).
      if (!onPage) {
        row.replaceChildren(el('div', { class: 'wapp__swap-empty wapp__swap-empty--calm' }, [el('span', { class: 'wapp__sub', text: known && crossKnown ? `$${dollarsHeld(held).toFixed(2)} available` : 'Reading your balance…' })]));
        return row;
      }
    }
    // On a token page (Solana tokens, small holdings): Bybit's layout like the trade box (owner 2026-12-22): Available balance above, a 0–100% slider.
    if (onPage && bal !== null) {
      row.classList.add('wtb-card');
      const from = s.from;
      const head = el('div', { class: 'wtb__head wtb-card__head' });
      const wrap = el('span', { class: 'wtb__have-wrap' }, [el('span', { class: 'wtb__have', text: `${shortAmount(fromSmallestUnit(bal, from.decimals))} ${from.symbol}` })]);
      if (!selling) {
        const add = el('button', { class: 'wtb__add', text: '+', attrs: { type: 'button', title: 'Add funds', 'aria-label': 'Add funds' } });
        add.addEventListener('click', () => document.querySelector<HTMLElement>('.nav-balance__deposit')?.click());
        wrap.append(add);
      }
      head.append(el('span', { class: 'wtb__label', text: 'Available balance' }), wrap);
      const native = from.mint === EVM_NATIVE_ADDRESS || from.mint === SOL_MINT;
      const most = shareOfBalance(bal, 100, native ? { cushion: cushionUnits(FEE_CUSHION[s.chain], from.decimals) } : null);
      const amt = Number(s.amount) || 0;
      const pctNow = most > 0n ? Math.min(100, Math.round((amt / Number(fromSmallestUnit(most, from.decimals))) * 100)) : 0;
      const slide = el('div', { class: 'wtb__slide' });
      const range = el('input', { class: 'wtb__range', attrs: { type: 'range', min: '0', max: '100', step: '1', 'aria-label': selling ? `Share of your ${from.symbol} to sell` : `Share of your ${from.symbol} to spend` } }) as HTMLInputElement;
      range.value = String(pctNow);
      range.disabled = most <= 0n;
      range.style.setProperty('--p', `${pctNow}%`);
      const marks = el('div', { class: 'wtb__marks' });
      for (const v of [0, 25, 50, 75, 100]) {
        const m = el('span', { class: `wtb__mark${v <= pctNow ? ' is-on' : ''}` });
        m.style.left = `${v}%`;
        marks.append(m);
      }
      const pct = el('span', { class: 'wtb__pct', text: amt > 0 ? `${pctNow}%` : '' });
      slide.append(marks, range, el('div', { class: 'wtb__ends' }, [el('span', { text: '0' }), pct, el('span', { text: '100%' })]));
      range.addEventListener('input', () => {
        range.style.setProperty('--p', `${range.value}%`);
        pct.textContent = `${range.value}%`;
      });
      range.addEventListener('change', () => {
        const v = Number(range.value);
        const step = 10n ** BigInt(Math.max(0, from.decimals - 8));
        const raw = (((most * BigInt(v)) / 100n) / step) * step;
        s.amount = v > 0 && raw > 0n ? fromSmallestUnit(v >= 100 ? (most / step) * step : raw, from.decimals) : '';
        s.notice = null;
        resetQuote();
        render();
        scheduleAuto();
      });
      row.append(head, slide);
      return row;
    }
    const chips = el('div', { class: 'wapp__swap-shares', attrs: { role: 'group', 'aria-label': 'Fill in part of your balance' } });
    for (const share of SHARES) {
      const label = share === 100 ? 'Max' : `${share}%`;
      const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: label, attrs: { type: 'button', 'aria-label': share === 100 ? 'Pay with the most you can' : `Pay with ${share} percent of your balance` } });
      b.disabled = bal === null || bal <= 0n;
      if (b.disabled) b.title = bal === null ? 'Waiting for your balance' : 'There is nothing to spend';
      else if (share === 100 && (s.from.mint === EVM_NATIVE_ADDRESS || s.from.mint === SOL_MINT)) b.title = 'The most you can spend, keeping a little back for the network fee';
      b.addEventListener('click', () => useShare(share));
      chips.append(b);
    }
    row.append(chips);
    // Round amounts of the network's coin or of a dollar stablecoin, one tap each. They fill the box; the review screen still comes before any signing.
    const amounts = quickAmountsFor(s.chain, s.from.symbol, s.from.mint === EVM_NATIVE_ADDRESS || s.from.mint === SOL_MINT);
    if (amounts.length > 0) {
      const quick = el('div', { class: 'wapp__swap-shares', attrs: { role: 'group', 'aria-label': 'Fill in a round amount' } });
      const from = s.from;
      for (const a of amounts) {
        const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: `${a} ${from.symbol}`, attrs: { type: 'button', 'aria-pressed': String(s.amount === a) } });
        if (!canAfford(a, from.decimals, bal)) {
          b.disabled = true;
          b.title = 'More than your balance';
        }
        b.addEventListener('click', () => {
          s.amount = a;
          s.notice = null;
          resetQuote();
          render();
          scheduleAuto();
        });
        quick.append(b);
      }
      row.append(quick);
    }
    return row;
  }

  const tokenButton = (side: 'from' | 'to'): HTMLElement => {
    const tk = s[side];
    const b = el('button', { class: 'wapp__token-btn', attrs: { type: 'button', 'data-sw-pick': side, 'aria-haspopup': 'dialog', 'aria-label': side === 'from' ? 'Choose the token you pay' : 'Choose the token you receive' } });
    b.append(tk ? avatar(tk.symbol, logoOf(s.chain, tk)) : el('span', { class: 'wapp-avatar', text: '?' }), el('span', { text: tk ? tk.symbol : 'Select token' }));
    if (tk && tk.verified === false) b.append(el('small', { class: 'wapp-flag', text: 'unverified' }));
    b.append(icon('M6 9l6 6 6-6', 14));
    b.addEventListener('click', () => {
      s.picker = s.picker?.side === side ? null : { side, query: '', results: [], loading: false };
      render();
    });
    return b;
  };

  /** The token's address under its box, so a look-alike name is never the only thing the user sees. */
  const tokenNote = (side: 'from' | 'to'): HTMLElement => {
    const tk = s[side];
    return el('span', { class: 'wapp__sub', text: tk ? (tk.mint === EVM_NATIVE_ADDRESS ? 'native coin' : short(tk.mint)) : '' });
  };

  /** Where the token list opens: directly under the token button that was pressed, inside that side's box. */
  const pickerSlot = (side: 'from' | 'to'): HTMLElement => el('div', { class: 'wapp__pick-slot', attrs: { 'data-sw-picker': side } });

  // The list closes on Esc, or on a press anywhere outside it (the token button itself toggles it).
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && s.picker) {
      s.picker = null;
      render();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Element | null;
    if (!s.picker || !t || t.closest('.wapp__pick-pop, .wapp-pk__card, .wapp__token-btn')) return;
    s.picker = null;
    render();
  });

  /** The token list opens as a window over the page, not as a drop-down squeezed into the swap box. */
  let pickerHost: HTMLElement | null = null;
  function renderPicker(): void {
    for (const slot of swapPanel.querySelectorAll<HTMLElement>('[data-sw-picker]')) slot.replaceChildren();
    const p = s.picker;
    if (!pickerHost) {
      pickerHost = el('div', { class: 'wapp-pk', attrs: { hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Select a token', 'data-lenis-prevent': '' } });
      document.body.append(pickerHost);
    }
    const host = pickerHost;
    if (!p) {
      host.hidden = true;
      host.replaceChildren();
      delete host.dataset.side;
      return;
    }
    let input = host.querySelector<HTMLInputElement>('input');
    let list = host.querySelector<HTMLElement>('.wapp-pk__list');
    let chips = host.querySelector<HTMLElement>('.wapp-pk__chips');
    if (!input || !list || !chips || host.dataset.side !== p.side) {
      // Built once per opening: the search box stays where it is while the list under it changes with every key.
      input = el('input', { class: 'wapp__input wapp-pk__search', attrs: { type: 'search', placeholder: isEvm(s.chain) ? 'Search a name or paste a contract address' : 'Search a name, symbol or paste a mint address', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Search tokens' } });
      const typed = input;
      typed.addEventListener('input', () => onSearchInput(typed.value));
      const close = el('button', { class: 'wapp-pk__x', attrs: { type: 'button', 'aria-label': 'Close' } });
      close.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      close.addEventListener('click', () => {
        s.picker = null;
        render();
      });
      chips = el('div', { class: 'wapp-pk__chips' });
      list = el('div', { class: 'wapp-pk__list' });
      const card = el('div', { class: 'wapp-pk__card' }, [
        el('div', { class: 'wapp-pk__head' }, [el('h2', { class: 'wapp-pk__title', text: p.side === 'from' ? 'Select the token you pay' : 'Select the token you receive' }), close]),
        typed,
        chips,
        list,
      ]);
      host.replaceChildren(card);
      host.dataset.side = p.side;
      input.value = p.query;
      host.hidden = false;
      input.focus();
    }
    if (input.value !== p.query) input.value = p.query;
    const row = (t: TokenInfo): HTMLElement => {
      const b = el('button', { class: 'wapp-pk__row', attrs: { type: 'button' } });
      b.append(avatar(t.symbol, logoOf(s.chain, t)), el('span', { class: 'wapp-pk__names' }, [el('strong', { text: t.symbol }, [t.mint === EVM_NATIVE_ADDRESS ? null : imitationChip(s.chain, t.mint, t.symbol, t.name)]), el('small', { text: `${t.name ? t.name + ' · ' : ''}${t.mint === EVM_NATIVE_ADDRESS ? 'native coin' : short(t.mint)}${t.verified === false ? ' · unverified' : ''}` })]));
      b.addEventListener('click', () => void pick(p.side, t));
      return b;
    };
    const searching = p.query.trim().length >= 2;
    const items = searching ? p.results : quickTokens();
    if (!searching) loadPopular();
    const shown = searching ? 20 : 40;
    chips.replaceChildren();
    if (!searching) {
      for (const t of items.slice(0, 5)) {
        const c = el('button', { class: 'wapp-pk__chip', attrs: { type: 'button' } });
        c.append(avatar(t.symbol, logoOf(s.chain, t)), el('span', { text: t.symbol }));
        c.addEventListener('click', () => void pick(p.side, t));
        chips.append(c);
      }
    }
    chips.hidden = searching || chips.childElementCount === 0;
    list.replaceChildren(el('small', { class: 'wapp-pk__group', text: searching ? 'Search results' : 'Popular and held tokens' }));
    if (p.loading) list.append(el('p', { class: 'wapp__fine', text: 'Searching…' }));
    else if (items.length === 0) list.append(el('p', { class: 'wapp__fine', text: 'No tokens found. Names and symbols are not unique: check the address before choosing.' }));
    for (const t of items.slice(0, shown)) list.append(row(t));
    // When the most-traded tokens could not be read, the list says why it is short instead of looking complete.
    if (!searching && popularFailed.has(s.chain) && !(popular.get(s.chain)?.tokens.length)) list.append(el('p', { class: 'wapp__fine', text: 'More tokens could not be loaded just now. Search by name, or paste a token address.' }));
    wantLogos(s.chain, items.slice(0, shown));
  }

  // ------------------------------------------------------------------ network rail (logos beside the sidebar)

  const railEl = document.querySelector<HTMLElement>('[data-rail]');
  /** Which screen the rail is beside: on Markets it filters the lists (or shows every network), on Swap it picks the network to swap on. */
  let railView: 'swap' | 'markets' = 'markets';

  /** Chooses a network for the whole Swings page: the swap, the chart and the token lists all follow it. */
  function selectChain(id: ChainId): void {
    if (s.chain !== id) {
      s.chain = id;
      s.from = null;
      s.to = null;
      s.picker = null;
      s.amount = '';
      resetQuote();
    }
    markets.setChain(id);
    renderRail();
    render();
    // On the Swap page a new network starts with its coin and a stablecoin, as a fresh page does.
    void applyDefaultPair();
  }

  // Exchanges beside the networks on a computer (owner 2026-12-13): a click keeps only tokens whose pool is on that exchange.
  // Each exchange with the networks it trades on: only those light up when a network is chosen (owner 2026-12-13).
  const VENUES: readonly [key: string, name: string, logo: string, chains: readonly string[]][] = [
    ['pump', 'Pump.fun', 'pump', ['solana']],
    ['raydium', 'Raydium', 'raydium', ['solana']],
    ['orca', 'Orca', 'orca', ['solana']],
    ['meteora', 'Meteora', 'meteora', ['solana']],
    ['uniswap', 'Uniswap', 'uniswap', ['ethereum', 'base', 'polygon', 'bnb']],
    ['pancakeswap', 'PancakeSwap', 'pancakeswap', ['bnb', 'ethereum', 'base']],
  ];
  function renderRail(): void {
    if (!railEl) return;
    railEl.replaceChildren();
    const listChain = markets.chain();
    // Every network at once: the Aretia mark, above the networks. It only filters the lists; the swap keeps its own network.
    if (railView === 'markets') {
      const all = el('button', { class: 'wapp__netbtn wapp__netbtn--all', attrs: { type: 'button', title: 'All networks', 'aria-pressed': String(listChain === ''), 'aria-label': 'All networks' } });
      all.append(el('img', { attrs: { src: '/assets/logo-mark.png', alt: '', width: '36', height: '36', draggable: 'false' } }));
      all.addEventListener('click', () => {
        // On a token page, the logo goes to Discover for every network.
        markets.leavePage();
        markets.setChain('');
        renderRail();
      });
      railEl.append(all);
    }
    for (const id of SCREEN_CHAIN_IDS) {
      const off = runtime.loaded && !isChainEnabled(id);
      const pressed = railView === 'swap' ? s.chain === id : listChain === id;
      const b = el('button', { class: 'wapp__netbtn', attrs: { type: 'button', title: off ? `${CHAINS[id].name} (switched off)` : CHAINS[id].name, 'data-off': String(off), 'aria-pressed': String(pressed), 'aria-label': `${CHAINS[id].name}${off ? ', switched off' : ''}` } });
      b.append(el('img', { attrs: { src: `/assets/chains/${id}.png`, alt: '', width: '36', height: '36', draggable: 'false' } }));
      b.addEventListener('click', () => {
        // On a token page, a network's logo goes to Discover for that network.
        if (railView === 'markets') markets.leavePage();
        selectChain(id);
      });
      railEl.append(b);
    }
    if (railView === 'markets') {
      const card = el('div', { class: 'wapp__venues', attrs: { role: 'group', 'aria-label': 'Exchanges' } });
      const chainNow = markets.chain();
      // A chosen exchange that does not trade on the newly chosen network is let go.
      const picked = VENUES.find(([k]) => k === markets.venue());
      if (picked && chainNow && !picked[3].includes(chainNow)) markets.setVenue('');
      for (const [key, name, logo, chains] of VENUES) {
        const on = markets.venue() === key;
        const fits = !chainNow || chains.includes(chainNow);
        const b = el('button', { class: 'wapp__netbtn wapp__netbtn--venue', attrs: { type: 'button', title: !fits ? `${name} is not on this network` : on ? `${name} (click again for every exchange)` : `Only ${name} tokens`, 'aria-pressed': String(on), 'aria-label': `${name} tokens`, 'data-fits': String(fits) } });
        b.disabled = !fits;
        b.append(el('img', { attrs: { src: `/assets/dex/${logo}.png`, alt: '', width: '36', height: '36', draggable: 'false' } }));
        b.addEventListener('click', () => {
          markets.setVenue(on ? '' : key);
          renderRail();
        });
        card.append(b);
      }
      railEl.append(card);
    }
  }

  const evmResume = { tried: false };

  /** Not signed in at all (owner 2026-12-20): one short line and one button that opens the site's Sign in, not a list of wallets. */
  const signedOut = (): boolean => document.querySelector('header.nav .aw-connect-btn')?.getAttribute('data-connected') !== 'true' && !host.getAddress() && !evm.account;
  function signInPrompt(): HTMLElement {
    const box = el('div', { class: 'wapp__stack' });
    const go = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Sign in or Join', attrs: { type: 'button' } });
    go.addEventListener('click', () => {
      const nav = document.querySelector<HTMLElement>('header.nav .aw-connect-btn');
      if (nav) nav.click();
      else document.querySelector<HTMLButtonElement>('[data-aretia-wallet-mount] button')?.click();
    });
    box.append(banner('info', 'Sign in or Join to trade.'), go);
    return box;
  }

  function evmConnect(): HTMLElement {
    if (signedOut()) return signInPrompt();
    const box = el('div', { class: 'wapp__stack' });
    if (evm.account) {
      // The wallet name and address line is not shown (owner 2026-12-15).
      return box;
    }
    if (evm.locked && evm.adapter) {
      // The wallet is still connected to this page, but it locked itself, so it shares no account until it is unlocked.
      const name = evm.walletName ?? 'Your wallet';
      const unlock = el('button', { class: 'wapp__btn wapp__btn--primary', text: `Unlock ${name}`, attrs: { type: 'button' } });
      unlock.addEventListener('click', () => {
        void evm
          .unlock()
          .then(() => {
            if (evm.adapter) linkEvm(evm.adapter);
            announceEvm();
            s.error = null;
            render();
          })
          .catch((e: unknown) => {
            s.error = e instanceof SwingsError ? e.message : `${name} could not be unlocked.`;
            render();
          });
      });
      box.append(banner('warn', `${name} is locked. This is the wallet's own lock, not Aretia's: unlock it to keep going. Aretia never sees your password.`), unlock);
      return box;
    }
    box.append(banner('info', 'Connect your wallet to swap on this network. Use a wallet for Ethereum-style networks, such as MetaMask, Coinbase Wallet or Rabby. Aretia never holds your keys.'));
    const look = (): void => {
      void evm
        .discover()
        .then((ws) => {
          s.walletChoices = ws.map((w) => ({ uuid: w.info.uuid, name: w.info.name }));
        })
        .catch(() => {
          s.walletChoices = [];
        })
        .finally(render);
    };
    const lookButton = (text: string): HTMLElement => {
      const b = el('button', { class: 'wapp__btn wapp__btn--primary', text, attrs: { type: 'button' } });
      b.addEventListener('click', () => {
        b.disabled = true;
        b.textContent = 'Looking…';
        look();
      });
      return b;
    };
    if (s.walletChoices === null) {
      // The wallets are looked for as soon as this is shown, so there is no extra click before Connect MetaMask appears.
      if (!evmAutoFound) {
        evmAutoFound = true;
        look();
      }
      box.append(el('p', { class: 'wapp__fine', text: 'Looking for your wallet…' }), lookButton('Find wallets'));
    } else if (s.walletChoices.length === 0 && !isProjectId(WC_PROJECT_ID)) {
      box.append(banner('warn', 'No Ethereum-style wallet was found in this browser. If MetaMask is installed, make sure it is enabled for this site and unlocked, then look again.'), lookButton('Look again'));
    }
    else {
      if (isProjectId(WC_PROJECT_ID)) {
        const wc = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Connect with WalletConnect (phone or hardware wallet)', attrs: { type: 'button' } });
        wc.addEventListener('click', () => {
          void connectWalletConnect(evm, WC_PROJECT_ID)
            .then(() => {
              if (evm.adapter) linkEvm(evm.adapter);
            announceEvm();
              s.error = null;
              render();
            })
            .catch((e: unknown) => {
              s.error = e instanceof SwingsError ? e.message : 'WalletConnect could not be connected.';
              render();
            });
        });
        box.append(wc);
      }
      for (const w of s.walletChoices) {
        const b = el('button', { class: 'wapp__btn wapp__btn--ghost', text: `Connect ${w.name}`, attrs: { type: 'button' } });
        b.addEventListener('click', () => {
          void evm
            .connect(w.uuid)
            .then(() => {
              if (evm.adapter) linkEvm(evm.adapter);
            announceEvm();
              s.error = null;
              render();
            })
            .catch((e: unknown) => {
              s.error = e instanceof SwingsError ? e.message : 'The wallet could not be connected.';
              render();
            });
        });
        box.append(b);
      }
    }
    return box;
  }

  /** Whether the token being bought needs an explicit "I understand" before the swap can go on. */
  const safetyNeedsAck = (): boolean => !!s.to && s.safety.key === `${s.chain}:${s.to.mint}` && !s.safety.loading && describeSafety(s.safety.risk).needsAcknowledgement && !s.safety.acknowledged;

  /** The tick box that must be set before a swap into a risky token can go on. */
  function acknowledgement(text: string): HTMLElement {
    const label = el('label', { class: 'wapp__fine' });
    const input = el('input', { attrs: { type: 'checkbox' } });
    input.checked = s.safety.acknowledged;
    input.addEventListener('change', () => {
      s.safety.acknowledged = input.checked;
      updateActions();
    });
    label.append(input, el('span', { text }));
    return label;
  }

  /**
   * The safety findings card ("Know before you sign") was removed. Only the confirmation that gates the Swap button stays: a token whose
   * check says it needs one still has to be acknowledged before the swap can go ahead.
   */
  function safetyBlock(): HTMLElement | null {
    if (!s.to || s.to.mint === EVM_NATIVE_ADDRESS || s.to.mint === SOL_MINT || s.safety.key !== `${s.chain}:${s.to.mint}`) return null;
    if (s.safety.loading) return null;
    const v = describeSafety(s.safety.risk);
    if (!v.needsAcknowledgement) return null;
    const box = el('div', { class: 'wapp__stack' });
    box.append(acknowledgement(' I have read the risks for this token and want to continue.'));
    return box;
  }

  function summaryRows(quote: Quote): HTMLElement {
    const sum = summarizeQuote(quote);
    const to = s.to!;
    const from = s.from!;
    const info = CHAINS[quote.request.chain];
    const fmt = (raw: bigint, d: number) => shortAmount(fromSmallestUnit(raw, d));
    const impactBps = s.sizeImpact === null ? null : Math.round(s.sizeImpact * 10_000);
    const mev = assessMevExposure(quote.request.slippageBps, impactBps, isPrivate(quote));
    const rows: [string, string][] = [
      ['You pay', `${fmt(sum.swap.amountIn + sum.aretiaFee.amount, from.decimals)} ${from.symbol}`],
      ['You receive (expected)', `${fmt(sum.swap.expectedOut, to.decimals)} ${to.symbol}`],
      ['Minimum you will receive', `${fmt(sum.swap.minOut, to.decimals)} ${to.symbol}`],
      ['Slippage allowed', `${(quote.request.slippageBps / 100).toFixed(2)}%`],
      ['Price impact (your trade size)', impactBps === null ? 'Not available' : `${(impactBps / 100).toFixed(2)}%`],
      ['Sandwich exposure', isPrivate(quote) ? 'lowered: sent privately' : mev.level],
      ['Route', sum.swap.route.join(' + ') || 'Not reported'],
      ['Network fee', sum.network ? `About ${fmt(sum.network.amount, info.nativeDecimals)} ${info.nativeSymbol}` : gasFreeFeeCoin() ? `Paid by Aretia, taken back in ${gasFreeFeeCoin()!.symbol}; no SOL needed` : `Paid in ${info.nativeSymbol}; shown by your wallet before you sign`],
      ['DEX / provider fee', sum.provider ? 'Included' : 'Included in the quoted price'],
      ['Aretia fee', sum.aretiaFee.state === 'off' ? 'None' : sum.aretiaFee.state === 'ready' ? (quote.costs.aretiaFee.asset && quote.costs.aretiaFee.asset.address.toLowerCase() === quote.request.to.address.toLowerCase() ? `${fmt(sum.aretiaFee.amount, to.decimals)} ${to.symbol} (${FEE_PERCENT}), taken from what this sale gives; the amounts above are after it` : `${fmt(sum.aretiaFee.amount, from.decimals)} ${from.symbol} (${FEE_PERCENT}), taken from the amount you entered`) : 'Paused: the fee address is not set up for this network yet'],
      ['Priced and built by', providerLabel(quote.providerId)],
    ];
    const dl = el('dl', { class: 'wapp__rows' });
    for (const [k, v] of rows) dl.append(el('div', {}, [el('dt', { text: k }), el('dd', { text: v })]));
    return dl;
  }


  function renderSwap(): void {
    const info = CHAINS[s.chain];
    const address = accountFor(s.chain);
    wantLogos(s.chain, [s.from, s.to]);
    // Laid out like the Trade tab: the network on top, then the swap on the left and the chart on the right.
    const card = swapCard;
    card.replaceChildren();
    // The price chart is public data, so it shows whether or not a wallet is connected or the network is enabled for
    // trading. It charts the token being bought, else the token being sold, else SOL on Solana (or the network's native
    // coin elsewhere). A native EVM coin is charted through its wrapped token.
    {
      // A stablecoin's chart is a flat line: when the other token of the pair is not one, that one is charted.
      const stable = (t: TokenInfo | null): boolean => !!t && ['USDC', 'USDT', 'USDG', 'DAI'].includes(t.symbol);
      const picked = s.to && !stable(s.to) ? s.to : s.from && !stable(s.from) ? s.from : (s.to ?? s.from);
      const target = picked
        ? { address: picked.mint === EVM_NATIVE_ADDRESS ? (WRAPPED_NATIVE as Record<string, string | undefined>)[s.chain] : picked.mint, symbol: picked.symbol, icon: picked.icon ?? null }
        : s.chain === 'solana'
          ? { address: SOL_MINT, symbol: 'SOL', icon: null }
          : { address: (WRAPPED_NATIVE as Record<string, string | undefined>)[s.chain], symbol: info.nativeSymbol, icon: null };
      // Opened over the Marketplace, the token's chart is already on the page behind, so the swap window carries none.
      // Drawn beside a token's page (the Swap page, a Marketplace token), the page carries the chart, so this one is not loaded as well.
      if (target.address && !swapDialogOpen() && !swapEmbedded) {
        swapChartCard.hidden = false;
        swapChart.show(s.chain, target.address, target.symbol, target.icon);
      } else {
        swapChartCard.hidden = true;
        swapChart.hide();
      }
      // After this draw has finished: opening the page puts the swap card into it, which draws the card again.
      if (target.address) {
        const stageChain = s.chain;
        const stageToken = { address: target.address, symbol: target.symbol, name: picked?.name ?? '', icon: target.icon };
        queueMicrotask(() => syncSwapStage(stageChain, stageToken));
      }
    }

    if (!isChainEnabled(s.chain)) {
      card.append(banner('warn', `${info.name} swaps are switched off at the moment, either by the operator or because the page could not reach its settings. Nothing on this network can be traded from this page right now. Reload to check again.`));
      return;
    }
    // A wallet already connected in the sidebar is reused here without asking again; only when it has not shared an
    // EVM account yet does the page offer the connect buttons (already listed, no extra "find wallets" click).
    if (isEvm(s.chain) && !evm.account && (host.getAddress() || host.getEvmWalletName?.()) && !evmResume.tried) {
      evmResume.tried = true;
      void evm.resume(host.getEvmWalletName?.() ?? host.getWalletName()).then(async (account) => {
        if (account && evm.adapter) {
          linkEvm(evm.adapter);
          announceEvm();
        } else if (s.walletChoices === null) s.walletChoices = (await evm.discover()).map((w) => ({ uuid: w.info.uuid, name: w.info.name }));
        render();
      });
    }
    // Buy / Sell first, before connecting too, so the page always says what the card does.
    if (swapEmbedded && embedToken) card.append(sideTabs());
    if (isEvm(s.chain)) card.append(evmConnect());
    if (!address) {
      if (!isEvm(s.chain) && signedOut()) card.append(signInPrompt());
      else if (!isEvm(s.chain)) {
        const connect = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Connect wallet', attrs: { type: 'button' } });
        connect.addEventListener('click', () => document.querySelector<HTMLButtonElement>('[data-aretia-wallet-mount] button')?.click());
        card.append(banner('info', 'Connect a Solana wallet to get a quote. Aretia never holds your keys.'), connect);
      }
      if (s.error) card.append(banner('warn', s.error));
      return;
    }

    // The person's last confirmed swap, one tap away: the pair and the amount fill in, and the new quote is still reviewed and confirmed.
    // Not on a token page (owner 2026-12-22): the last swap is usually another token, and the box there is only about this one.
    const last = s.phase === 'idle' && s.amount === '' && !(swapEmbedded && embedToken) ? lastSwapOf([...history.list(host.getAddress()), ...history.list(evm.account)]) : null;
    if (last) {
      const again = el('button', { class: 'wapp__chip wapp__chip--btn', text: `Repeat last swap: ${repeatLabel(last)}`, attrs: { type: 'button', title: 'Fills in the same two tokens and amount. You still review the new price and confirm.' } });
      again.addEventListener('click', () => void repeatSwap(last));
      card.append(el('div', { class: 'wapp__row' }, [again]));
    }
    const simple = simpleBuy();
    // On a token page the card is one amount, one line of what you get, one button (owner 2026-12-18, Apple-style).
    const onPage = swapEmbedded && !!embedToken;
    const pageSell = onPage && embedSide === 'sell';
    swapPanel.toggleAttribute('data-page', onPage);
    // Which side the token page is on, so the full card is green to buy and red to sell like the trade box (owner 2026-12-22).
    if (onPage) swapPanel.setAttribute('data-side', pageSell ? 'sell' : 'buy');
    else swapPanel.removeAttribute('data-side');
    swapPanel.removeAttribute('data-nothing');
    swapPanel.removeAttribute('data-onebox');
    // The Swap page gets the same clean look, keeping both token choices and the switch (owner 2026-12-18).
    swapPanel.toggleAttribute('data-flat', !onPage);
    const amount = el('input', { class: 'wapp__swap-amount', attrs: { inputmode: 'decimal', placeholder: onPage ? (pageSell ? 'Quantity' : 'Value') : simple ? '0' : '0.0', autocomplete: 'off', 'aria-label': simple ? 'Amount in dollars' : 'Amount to pay' } });
    amount.value = s.amount;
    amount.addEventListener('input', () => {
      s.amount = amount.value;
      if (s.phase !== 'idle') {
        resetQuote();
        render();
      } else updateActions();
      scheduleAuto();
    });
    card.append(
      el('div', { class: 'wapp__swap-box' }, [
        el('div', { class: 'wapp__row' }, [el('span', { class: 'wapp__eyebrow', text: 'You pay' }), tokenNote('from')]),
        el('div', { class: 'wapp__swap-main' }, simple ? [el('span', { class: 'wapp__swap-dollar', text: '$' }), amount] : pageSell && s.from ? [amount, el('span', { class: 'wapp__swap-unit', text: s.from.symbol })] : [tokenButton('from'), amount]),
        pickerSlot('from'),
        shareRow(),
      ]),
    );
    const flip = el('button', { class: 'wapp__swap-flip', attrs: { type: 'button', 'aria-label': 'Switch the two tokens' } }, [icon('M7 7h12l-3-3M17 17H5l3 3')]);
    flip.addEventListener('click', () => {
      const was = s.from;
      s.from = s.to;
      s.to = was;
      s.picker = null;
      s.amount = '';
      resetQuote();
      if (s.to) void loadSafety(s.chain, s.to.mint);
      else s.safety = { key: '', loading: false, risk: null, acknowledged: false };
      render();
    });
    card.append(flip);
    // The amount to receive fills in by itself as soon as a price is read.
    const reading = s.phase === 'quoting' && rawAmount() !== null;
    const estimate = s.quote && s.to && s.phase !== 'idle' && s.phase !== 'quoting' ? shortAmount(fromSmallestUnit(s.quote.expectedOut, s.to.decimals)) : reading ? '…' : '0.0';
    // The simple buy says what the amount buys in one line instead of the receive box (hidden by the page's CSS).
    // Bybit's "Buying amount" row on a token page, always in view.
    if (onPage && s.to && !swapPanel.hasAttribute('data-onebox') && !swapPanel.hasAttribute('data-nothing')) {
      const v = estimate === '…' ? 'Getting the best price…' : `${estimate === '0.0' ? '0' : tokenAmount(estimate.replace(/,/g, ''))} ${s.to.symbol}`;
      card.append(el('div', { class: `wtb__get${estimate === '…' ? ' is-loading' : ''}` }, [el('span', { class: 'wtb__get-k', text: pageSell ? 'Selling for' : 'Buying amount' }), el('span', { class: 'wtb__get-main', text: v })]));
    } else if ((simple || onPage) && s.to && (reading || estimate !== '0.0')) card.append(el('p', { class: 'wapp__swap-get', text: estimate === '…' ? 'Getting the price…' : `You get ≈ ${estimate} ${s.to.symbol}` }));
    swapPanel.toggleAttribute('data-simple', simple);
    card.append(
      el('div', { class: 'wapp__swap-box wapp__swap-receive' }, [
        el('div', { class: 'wapp__row' }, [el('span', { class: 'wapp__eyebrow', text: 'You receive' }), tokenNote('to')]),
        el('div', { class: 'wapp__swap-main' }, [tokenButton('to'), el('output', { class: 'wapp__swap-out', text: estimate })]),
        pickerSlot('to'),
      ]),
    );

    // What needs a decision, or stops the swap, stays in view. Everything else is in the Details beneath.
    const ready = s.quote && s.phase !== 'idle' && s.phase !== 'quoting';
    // Aretia's check of the token being bought is always in view before the swap button: know before you sign.
    {
      const safety = safetyBlock();
      if (safety) card.append(safety);
    }
    // Every cost in one line before the button, and a warning when the trade would lose more than 3% (owner 2026-12-25).
    if (ready && s.quote && s.to) {
      const sum = summarizeQuote(s.quote);
      const info = CHAINS[s.quote.request.chain];
      const all = allInLine({
        feeBps: sum.aretiaFee.state === 'off' ? 0 : 58,
        impactBps: s.sizeImpact === null ? null : Math.round(s.sizeImpact * 10_000),
        network: sum.network ? `about ${shortAmount(fromSmallestUnit(sum.network.amount, info.nativeDecimals))} ${info.nativeSymbol}` : gasFreeFeeCoin() ? 'paid by Aretia' : null,
        minOut: `${shortAmount(fromSmallestUnit(sum.swap.minOut, s.to.decimals))} ${s.to.symbol}`,
      });
      card.append(el('p', { class: 'wapp__allin', text: all.text }));
      if (all.warn) card.append(banner('warn', all.warn));
      // A trade bots could sandwich is said in the main view, not only in Details; so is one sent privately because of it.
      else if (isPrivate(s.quote)) card.append(banner('info', 'This trade is sent privately, so bots are less likely to trade against it.'));
      else if (assessMevExposure(s.quote.request.slippageBps, s.sizeImpact === null ? null : Math.round(s.sizeImpact * 10_000)).level === 'high') card.append(banner('warn', 'Bots could take part of this trade (high sandwich risk). A smaller amount or lower slippage protects you.'));
    }
    if (ready && s.quote?.notes) for (const n of s.quote.notes) card.append(banner('info', n));
    if (ready && s.prepared) {
      const offer = s.gasOffer;
      const blockers = offer ? s.prepared.simulation.blockers : [...s.prepared.simulation.blockers, ...s.extraBlockers];
      for (const b of new Set(blockers.map(friendlyBlocker))) card.append(banner('warn', b));
      if (offer && s.prepared.simulation.blockers.length === 0) card.append(gasOfferBox(offer));
    }
    // The best route failed its checks. Another one may exist, but it is only offered, never used automatically.
    if (s.phase === 'quoted' && s.error && s.quote && s.alternatives.length > 0) {
      const alt = s.alternatives[0]!;
      const worse = AretiaRouter.degradationBps(s.quote, alt);
      const offer = el('div', { class: 'wapp__result' });
      offer.append(el('p', { class: 'wapp__fine', text: `Another route (${providerLabel(alt.providerId)}) is available. It pays ${fromSmallestUnit(alt.expectedOut, s.to!.decimals)} ${s.to!.symbol}${worse > 0 ? `, ${(worse / 100).toFixed(2)}% less than the route shown above` : ''}.` }));
      const use = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Use this route instead', attrs: { type: 'button' } });
      use.addEventListener('click', () => {
        s.quote = alt;
        s.alternatives = s.alternatives.slice(1);
        s.error = null;
        void review();
      });
      offer.append(use);
      card.append(offer);
    }

    const actions = el('div', { class: 'wapp__row-actions', attrs: { 'data-sw-actions': '' } });
    card.append(actions);
    // Both balances under the button on a token page, as Bybit does.
    if (onPage && s.from && s.to && !swapPanel.hasAttribute('data-onebox') && !swapPanel.hasAttribute('data-nothing')) {
      const held = heldRows();
      const valueOf = (t: TokenInfo): string => {
        const r = held.find((x) => (x.address ?? (s.chain === 'solana' ? SOL_MINT : EVM_NATIVE_ADDRESS)).toLowerCase() === t.mint.toLowerCase());
        return r ? r.value.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : '0';
      };
      const pay = pageSell ? s.to : s.from;
      const tok = pageSell ? s.from : s.to;
      card.append(el('div', { class: 'wtb__bals' }, [el('span', { class: 'wtb__label', text: `${pay.symbol} balance` }), el('span', { class: 'wtb__bal', text: valueOf(pay) }), el('span', { class: 'wtb__label', text: `${tok.symbol} balance` }), el('span', { class: 'wtb__bal', text: valueOf(tok) })]));
    }
    // A failed swap is told once, below, with what to try; it is not repeated here.
    // One short line each: the router's long explanations (which provider did not answer, and why) do not belong in the box.
    if (s.error && !(s.phase === 'done' && s.execution?.status === 'failed')) card.append(banner('warn', /^No route was found/.test(s.error) ? `Can't fill this trade right now. Try a smaller amount${s.from?.symbol === 'SOL' ? '' : ' or pay with SOL'}.` : s.error));
    if (s.notice) card.append(banner('info', s.notice));
    const gasFree = knownSponsorTerms();
    const lowGas = !isEvm(s.chain) && s.gas.lamports !== null && s.gas.lamports < SOLANA_GAS_MIN_LAMPORTS && host.getAddress();
    const feeCoin = gasFreeFeeCoin();
    if (lowGas && gasFree && feeCoin) {
      // Gas-free (src/swings/solana/sponsor.ts): Aretia pays the SOL fee, paid back in the coin being spent, or on a sell in the USDC/USDT it gives.
      if (!onPage) card.append(banner('info', `No SOL needed · network fee paid in ${feeCoin.symbol} (about $${(Number(gasFree.charge.baseUnits) / 1e6).toFixed(2)})`));
    } else if (lowGas && !s.error && !/Add a little SOL/.test(card.textContent ?? '')) {
      // Said once: the card may already carry the same reason above the button.
      card.append(banner('warn', 'Add a little SOL (about 0.01) to pay the network fee.'));
    }
    if (s.phase === 'tracking') card.append(banner('info', 'Sent. Waiting for the network to confirm. Do not send it again.'));
    if (s.phase === 'done' && s.execution) {
      const ex = s.execution;
      if (ex.status === 'confirmed') card.append(banner('ok', `Done. Confirmed on-chain.${timingNote ? ` ${timingNote}` : ''}`));
      else if (ex.status === 'failed') {
        card.append(banner('warn', ex.error ?? 'The transaction failed on-chain. Your tokens were not swapped.'));
        card.append(el('p', { class: 'wapp__fine', text: 'The usual reasons: the price moved more than your slippage allows (new tokens can move several percent in seconds), or the token keeps a fee on every trade. Open Details, choose a higher slippage such as 3%, and try again.' }));
        // One tap instead of "open Details, pick 3%, try again": the wider limit is applied and the swap is quoted again. The person
        // still reviews the new quote and confirms it, so nothing is sent for them.
        const retry = retrySlippageBps(s.slippageBps);
        if (retry !== null) {
          const again = el('button', { class: 'wapp__btn wapp__btn--primary', text: `Try again with ${retry / 100}% slippage`, attrs: { type: 'button' } });
          again.addEventListener('click', () => {
            s.slippageBps = retry;
            s.slippageTouched = true;
            resetQuote();
            render();
            scheduleAuto();
          });
          card.append(again);
          card.append(el('p', { class: 'wapp__fine', text: `This lets the price move up to ${retry / 100}% against you before the swap is refused. You will see the new quote and confirm it again.` }));
        }
      } else card.append(banner('info', 'Still waiting for confirmation. Check the transaction before trying again; the swap may still land.'));
      if (ex.txId) card.append(el('a', { text: 'View transaction', attrs: { href: EXPLORER_TX[ex.chain] + encodeURIComponent(ex.txId), target: '_blank', rel: 'noopener noreferrer' } }));
    }

    // The details: settings and the full account of the route, closed unless the person opens them.
    const more = el('details', { class: 'wapp__more wapp__swap-more' }, [el('summary', { text: 'Details' })]);
    more.open = detailsOpen;
    more.addEventListener('toggle', () => {
      detailsOpen = more.open;
    });
    // Details hold only the slippage and what follows it (owner 2026-12-18).
    const slip = el('div', { class: 'wapp__slip', attrs: { role: 'group', 'aria-label': 'Slippage' } });
    slip.append(el('span', { class: 'wapp__eyebrow', text: 'Slippage' }));
    for (const bps of SLIPPAGE_PRESETS_BPS) {
      const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: `${bps / 100}%`, attrs: { type: 'button', 'aria-pressed': String(s.slippageBps === bps) } });
      b.addEventListener('click', () => {
        s.slippageBps = bps;
        s.slippageTouched = true;
        saveSlippage(browserStorage(), bps);
        resetQuote();
        render();
        scheduleAuto();
      });
      slip.append(b);
    }
    more.append(slip);
    if (!s.slippageTouched && s.marketSlippage?.reason && s.slippageBps === s.marketSlippage.bps) {
      more.append(el('p', { class: 'wapp__fine', text: `Set to ${s.marketSlippage.bps / 100}% for you because this is ${s.marketSlippage.reason}. Choose another to change it.` }));
    }
    if (canProtect()) {
      const label = el('label', { class: 'wapp__fine' });
      const box = el('input', { attrs: { type: 'checkbox' } });
      box.checked = s.protect ?? (s.quote !== null && isPrivate(s.quote));
      box.addEventListener('change', () => {
        s.protect = box.checked;
        resetQuote();
        render();
        scheduleAuto();
      });
      label.append(box, el('span', { text: ' Send privately (through Jito): bots are less likely to trade against you. It adds about 0.00001 SOL and is not a guarantee. It turns on by itself for trades bots often target.' }));
      more.append(label);
    }
    for (const f of s.failures) more.append(el('p', { class: 'wapp__fine', text: f.text.startsWith('Preparing: ') ? f.text : f.answered ? `${f.text}${s.quote ? ' Other routes were used.' : ''}` : `A provider did not answer (${f.text}).${s.quote ? ' Other routes were used.' : ''}` }));
    if (ready && s.quote) {
      const q = s.quote;
      more.append(el('span', { class: 'wapp__eyebrow', text: 'The route' }));
      more.append(summaryRows(q));
      if (s.alternatives.length > 0) {
        const others = el('details', { class: 'wapp__more' }, [el('summary', { text: `${s.alternatives.length} other route${s.alternatives.length === 1 ? '' : 's'}` })]);
        for (const alt of s.alternatives) others.append(el('p', { class: 'wapp__fine', text: `${providerLabel(alt.providerId)}: ${fromSmallestUnit(alt.expectedOut, s.to!.decimals)} ${s.to!.symbol}` }));
        more.append(others);
      }
      const mev = assessMevExposure(q.request.slippageBps, s.sizeImpact === null ? null : Math.round(s.sizeImpact * 10_000), isPrivate(q));
      if (mev.level !== 'low') more.append(banner('warn', mev.note));
      if (s.prepared) for (const w of s.prepared.simulation.warnings) more.append(banner('info', w));
      for (const n of summarizeQuote(q).notes) if (!n.startsWith('No Aretia fee')) more.append(el('p', { class: 'wapp__fine', text: n }));
    }
    card.append(more);
    if (swapEmbedded && embedToken) card.append(tokenNotes());
    // Price orders removed from the swap card (owner 2026-12-15).
    renderPicker();
    updateActions();
  }

  /** Buy without ETH: one signature, Aretia sends it and takes the gas back in USDC. */
  function gasOfferBox(offer: NonNullable<typeof s.gasOffer>): HTMLElement {
    const box = el('div', { class: 'wapp-gasfree' });
    const usd = (u: bigint): string => `$${(Number(u) / 1e6).toFixed(2)}`;
    box.append(el('strong', { text: 'No ETH needed' }), el('p', { class: 'wapp__fine', text: `Aretia pays the Base network fee and takes it from your USDC: about ${usd(offer.fee)}. You sign once; nothing else to approve.` }));
    const go = el('button', { class: 'wapp__btn wapp__btn--primary', text: offer.busy ? 'Confirm in your wallet…' : `Buy ${s.to?.symbol ?? ''} with USDC`, attrs: { type: 'button' } }) as HTMLButtonElement;
    go.disabled = offer.busy;
    go.addEventListener('click', () => {
      const provider = evm.provider as unknown as { request(a: { method: string; params?: unknown[] }): Promise<unknown> } | null;
      if (!provider || !evm.account) return;
      offer.busy = true;
      offer.note = '';
      render();
      void import('./walletGasBuy')
        .then((g) => g.runGasBuy(provider, evm.account!, offer.swap, offer.amount))
        .then(({ hash }) => {
          offer.note = `Sent. Your tokens arrive in a few seconds: basescan.org/tx/${hash}`;
          window.setTimeout(() => loadBalance(), 6000);
        })
        .catch((e: unknown) => {
          offer.note = e instanceof Error ? e.message : 'The buy was not sent. Nothing left your wallet.';
        })
        .finally(() => {
          offer.busy = false;
          render();
        });
    });
    box.append(go);
    if (offer.note) box.append(el('p', { class: 'wapp__fine', text: offer.note, attrs: { role: 'status' } }));
    return box;
  }

  /** "Tell me at this price": a watch on the token being bought (else sold) that rings when its price is reached. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- not wired up yet on main; kept so the lint check passes
  function priceOrderCard(): HTMLElement {
    const box = el('details', { class: 'wapp__more wapp-po' });
    const all = orders.list();
    box.append(el('summary', { text: all.length === 0 ? 'Price orders' : `Price orders (${all.filter((o) => o.hitAt === null).length} watching)` }));
    const picked = s.to ?? s.from;
    let side: OrderSide = s.to ? 'buy' : 'sell';
    if (picked) {
      const key = watchKey(s.chain, picked.mint);
      const now = el('p', { class: 'wapp__fine', text: `${picked.symbol} now: ${orderPrices[key] != null ? formatPrice(orderPrices[key] ?? null) : 'reading…'}` });
      const sideSel = el('select', { class: 'wapp-po__side', attrs: { 'aria-label': 'Buy or sell' } }, [el('option', { text: 'Buy when the price falls to', attrs: { value: 'buy' } }), el('option', { text: 'Sell when the price rises to', attrs: { value: 'sell' } })]);
      sideSel.value = side;
      sideSel.addEventListener('change', () => { side = sideSel.value === 'sell' ? 'sell' : 'buy'; });
      const price = el('input', { class: 'wapp-po__price', attrs: { inputmode: 'decimal', placeholder: 'Price in US dollars', autocomplete: 'off', 'aria-label': 'Target price in US dollars' } });
      const add = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Tell me', attrs: { type: 'button' } });
      const msg = el('p', { class: 'wapp__fine', attrs: { 'aria-live': 'polite' } });
      add.addEventListener('click', () => {
        const target = parseTarget(price.value);
        if (target === null) { msg.textContent = 'Enter a price above zero, like 0.25.'; return; }
        const made = orders.add({ chain: s.chain, address: picked.mint, symbol: picked.symbol, name: picked.name, icon: picked.icon ?? null, side, targetUsd: target });
        if (!made) { msg.textContent = 'You have as many price orders as can be kept. Remove one first.'; return; }
        // Asked once, on this press: with it, Aretia can tell the person even while they are on another tab or window.
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
        } catch {
          // Not offered here; the bell still tells them.
        }
        void checkPriceOrders();
        pushOrders();
        render();
        swapPanel.querySelector<HTMLDetailsElement>('.wapp-po')?.setAttribute('open', '');
      });
      box.append(now, el('div', { class: 'wapp-po__form' }, [sideSel, price, add]), msg);
      if (orderPrices[key] === undefined) {
        void rowsFromFavourites([{ chain: s.chain, address: picked.mint, symbol: picked.symbol, name: picked.name, icon: picked.icon ?? null, addedAt: Date.now() }]).then((r) => {
          orderPrices[key] = r[0]?.priceUsd ?? null;
          now.textContent = `${picked.symbol} now: ${formatPrice(orderPrices[key] ?? null)}`;
        }).catch(() => undefined);
      }
    } else box.append(el('p', { class: 'wapp__fine', text: 'Choose a token above to set a price for it.' }));
    box.append(el('p', { class: 'wapp__fine', text: 'Aretia follows the price from the chain every few seconds and tells you when it is reached, while this page is open (on another tab too, if you allow notifications). Nothing is bought or sold for you: you open the swap and confirm it yourself.' }));
    if (all.length > 0) {
      const list = el('ul', { class: 'wapp-po__list' });
      for (const o of all) {
        const del = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Remove', attrs: { type: 'button', 'aria-label': `Remove the ${o.symbol} price order` } });
        del.addEventListener('click', () => { orders.remove(o.id); pushOrders(); render(); swapPanel.querySelector<HTMLDetailsElement>('.wapp-po')?.setAttribute('open', ''); });
        const state = o.hitAt === null ? 'watching' : `reached at ${formatPrice(o.hitPrice)}`;
        list.append(el('li', {}, [el('span', { text: `${o.symbol}: ${o.side === 'buy' ? 'buy at or below' : 'sell at or above'} ${formatPrice(o.targetUsd)} · ${state}` }), del]));
      }
      box.append(list);
    }
    ordersChanged = () => { if (!box.open) return; render(); swapPanel.querySelector<HTMLDetailsElement>('.wapp-po')?.setAttribute('open', ''); };
    return box;
  }


  // ------------------------------------------------------------------ the swap window (review, in progress, result)

  /** Where the swap stands, as the window shows it; null while there is nothing to show (or the window is not open). */
  function sheetModel(): SheetModel | null {
    if (!sheetOpen || !s.from || !s.to || !s.quote) return null;
    const stage = stageFor(s.phase, s.execution, !!s.error);
    if (!stage) return null;
    const q = s.quote;
    const from = s.from;
    const to = s.to;
    const sum = summarizeQuote(q);
    const info = CHAINS[q.request.chain];
    const fmt = (raw: bigint, d: number): string => shortAmount(fromSmallestUnit(raw, d));
    const inN = Number(fromSmallestUnit(sum.swap.amountIn, from.decimals));
    const outN = Number(fromSmallestUnit(sum.swap.expectedOut, to.decimals));
    // The slip shows only what a person needs to decide: the rate (above), the least they get, the slippage and what it costs. The network
    // fee and Aretia's fee are shown as one line, added together when both are in the same coin; the route is not shown.
    const rows: [string, string][] = [['Minimum you receive', `${fmt(sum.swap.minOut, to.decimals)} ${to.symbol}`]];
    rows.push(['Slippage allowed', `${(q.request.slippageBps / 100).toFixed(2)}%`]);
    const payIsCoin = (from.mint === EVM_NATIVE_ADDRESS || from.mint === SOL_MINT) && from.decimals === info.nativeDecimals;
    const aretia = sum.aretiaFee.state === 'ready' && sum.aretiaFee.amount > 0n ? sum.aretiaFee.amount : 0n;
    let fees: string;
    if (sum.network && (aretia === 0n || payIsCoin)) fees = `About ${fmt(sum.network.amount + aretia, info.nativeDecimals)} ${info.nativeSymbol}`;
    else if (sum.network) fees = `About ${fmt(sum.network.amount, info.nativeDecimals)} ${info.nativeSymbol} + ${fmt(aretia, from.decimals)} ${from.symbol}`;
    else if (aretia > 0n) fees = `${fmt(aretia, from.decimals)} ${from.symbol}, plus the network fee your wallet shows`;
    else {
      const coin = gasFreeFeeCoin();
      fees = coin ? `Network fee paid by Aretia, taken back in ${coin.symbol} (about $${(Number(knownSponsorTerms()?.charge.baseUnits ?? 0) / 1e6).toFixed(2)})` : `The network fee your wallet shows, in ${info.nativeSymbol}`;
    }
    rows.push(['Fees', fees]);
    const ex = s.execution;
    const ok = s.prepared?.simulation.ok === true && s.extraBlockers.length === 0 && !safetyNeedsAck();
    return {
      stage,
      chainName: info.name,
      pay: { symbol: from.symbol, amount: fmt(sum.swap.amountIn + sum.aretiaFee.amount, from.decimals), icon: logoOf(s.chain, from) },
      receive: { symbol: to.symbol, amount: fmt(sum.swap.expectedOut, to.decimals), icon: logoOf(s.chain, to) },
      rate: rateLabel(inN, outN, from.symbol, to.symbol),
      // The receipt: what it cost and when it finished, next to the link to the network's own record.
      rows: stage === 'review' ? rows : stage === 'done' ? [...rows.filter(([k]) => k === 'Fees'), ['Finished', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })]] : [],
      refreshAt: null,
      blockers: stage === 'review' ? [...(s.prepared?.simulation.blockers ?? []), ...s.extraBlockers] : [],
      notices: stage === 'review' ? [...(q.notes ?? []), ...(s.notice ? [s.notice] : [])] : [],
      canConfirm: ok,
      confirmLabel: safetyNeedsAck() ? 'Tick the box to continue' : `Confirm ${side().word.toLowerCase()}`,
      ack: stage === 'review' ? safetyBlock() : null,
      details: null,
      walletName: isEvm(q.request.chain) ? (evm.walletName ?? null) : host.getWalletName(),
      error: stage === 'failed' ? (s.error ?? ex?.error ?? 'The transaction failed on-chain.') : stage === 'unconfirmed' ? 'The network has not confirmed this swap yet. It may still go through.' : null,
      hint: stage === 'failed' ? 'The usual reasons: the price moved more than your slippage allows (new tokens can move several percent in seconds), or the token keeps a fee on every trade. Open Details under the swap, choose a higher slippage such as 3%, and try again.' : stage === 'unconfirmed' ? 'Check the transaction before trying again.' : null,
      txUrl: ex?.txId && (stage === 'done' || stage === 'unconfirmed') ? EXPLORER_TX[ex.chain] + encodeURIComponent(ex.txId) : null,
      timing: stage === 'done' && timingNote ? timingNote : null,
      stepByStep: s.stepByStep,
    };
  }

  const sheet = mountSwapSheet({
    confirm: () => void swapNow(),
    cancel: () => {
      sheetOpen = false;
      syncSheet();
    },
    hide: () => {
      sheetOpen = false;
      syncSheet();
    },
    done: () => {
      resetQuote();
      s.amount = '';
      render();
      // Phones: a Buy or Sell opened from a token page ends back on that page, with the sheet closed.
      if (swapEmbedded) closeInsight();
    },
    retry: () => {
      resetQuote();
      render();
      scheduleAuto();
    },
    stepByStep: () => {
      if (evm.adapter) evm.adapter.allowBatch = false;
      s.stepByStep = false;
      s.notice = null;
      void swapNow();
    },
  });

  function syncSheet(): void {
    const m = sheetModel();
    if (m) sheet.show(m);
    else sheet.hide();
  }

  /** The email / Google wallet, which signs without a pop-up. */
  const silentWallet = (): boolean => (isEvm(s.chain) ? evm.walletName : host.getWalletName()) === EMAIL_WALLET_NAME;

  /** What is being paid, in dollars: a dollar coin counts as itself, anything else from the value of what is held of it. */
  function payUsd(): number | null {
    const from = s.from;
    const units = rawAmount();
    if (!from || units === null) return null;
    if (essentialTokens(s.chain).stables.some((t) => t.mint.toLowerCase() === from.mint.toLowerCase())) return Number(fromSmallestUnit(units, from.decimals));
    const bal = currentBalance();
    const native = from.mint === EVM_NATIVE_ADDRESS || from.mint === SOL_MINT;
    const row = heldRows().find((r) => r.chain === s.chain && (r.address === null ? native : r.address.toLowerCase() === from.mint.toLowerCase()));
    if (!bal || !row || !(row.value > 0)) return null;
    return row.value * (Number(units) / Number(bal));
  }

  function tapSends(): boolean {
    return oneTap({
      payUsd: payUsd(),
      impactBps: s.sizeImpact === null ? null : Math.round(s.sizeImpact * 10_000),
      notes: (s.quote?.notes?.length ?? 0) + (s.notice ? 1 : 0),
      // While the token's check is still being read there is nothing to point out yet, so the review is kept.
      needsAck: safetyNeedsAck() || s.safety.loading,
    });
  }

  function updateActions(): void {
    syncSheet();
    const actions = swapPanel.querySelector<HTMLElement>('[data-sw-actions]');
    if (!actions) return;
    actions.replaceChildren();
    const amountIn = rawAmount();
    const btn = (label: string, handler: () => void, disabled = false): HTMLButtonElement => {
      const b = el('button', { class: 'wapp__btn wapp__btn--primary wapp__swap-go', text: label, attrs: { type: 'button' } });
      b.disabled = disabled;
      b.addEventListener('click', handler);
      return b;
    };
    const problem = s.from && s.to && s.from.mint === s.to.mint ? 'Choose two different tokens.' : amountIn !== null ? balanceProblem(amountIn) : null;
    if (s.phase === 'done') {
      actions.append(
        btn('New swap', () => {
          resetQuote();
          s.amount = '';
          render();
        }),
      );
      return;
    }
    if (s.phase === 'signing') return void actions.append(btn(silentWallet() ? `${side().word === 'Sell' ? 'Selling' : 'Buying'} ${side().symbol}…` : 'Confirm in your wallet…', () => undefined, true));
    if (s.phase === 'tracking') return void actions.append(btn('Waiting for the network…', () => undefined, true));
    if (s.phase === 'quoted' && s.error) return void actions.append(btn('Try again', () => void getQuote()));
    if (s.phase === 'idle' && s.error && amountIn !== null && s.from && s.to) return void actions.append(btn('Try again', () => void getQuote()));
    if (s.phase === 'idle' || s.phase === 'quoting' || s.phase === 'preparing') {
      const label = !s.from || !s.to ? 'Choose the tokens' : shortOfMoney ? 'Insufficient balance' : amountIn === null ? (s.amount.trim() ? 'Enter a valid amount' : simpleBuy() ? `Buy ${s.to.symbol}` : swapEmbedded && embedToken && embedSide === 'sell' && s.from ? `Sell ${s.from.symbol}` : 'Enter an amount') : problem ? problem : 'Getting the best price…';
      const b = btn(label, () => undefined, true);
      b.classList.toggle('is-short', label === 'Insufficient balance');
      actions.append(b);
      return;
    }
    // A price is on screen and its transaction has been checked: one button.
    const ok = s.prepared?.simulation.ok === true && s.extraBlockers.length === 0 && !safetyNeedsAck();
    actions.append(btn(safetyNeedsAck() ? 'Tick the box above to continue' : `${side().word} ${side().symbol}`, () => {
      setSheetVerb(side().word, side().symbol);
      // One tap for an ordinary trade; the review stays for the ones worth a second look (walletOneTap.ts).
      if (tapSends()) void swapNow();
      sheetOpen = true;
      syncSheet();
    }, !ok));
    if (s.stepByStep && ok) {
      const steps = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Send it one step at a time', attrs: { type: 'button' } });
      steps.addEventListener('click', () => {
        if (evm.adapter) evm.adapter.allowBatch = false;
        s.stepByStep = false;
        s.notice = null;
        void swapNow();
      });
      actions.append(steps);
    }
  }

  /** Keeps the cursor in the amount box when the screen is redrawn around it (a quiet price refresh, a result arriving). */
  /**
   * On a token page the card waits, with its receive box, switch and main button hidden, until it knows which way this person buys:
   * the usual swap (money on this network) or a one-step panel from another network. Otherwise a refresh showed the usual card for a
   * moment before the panel replaced it (owner 2026-12-18). Never longer than DECIDE_MS; a signed-out visitor sees the card at once.
   */
  function markDeciding(): void {
    const left = embedAt + DECIDE_MS - Date.now();
    let deciding = false;
    if (embedAt > 0 && left > 0 && swapEmbedded && accountFor(s.chain)) {
      const bal = currentBalance();
      deciding = !s.from || !s.to || bal === null || (bal === 0n && (!crossKnown || heldRows().length === 0));
    }
    swapPanel.toggleAttribute('data-deciding', deciding);
    clearTimeout(decideTimer);
    if (deciding) decideTimer = setTimeout(render, left + 20);
  }
  function render(): void {
    const active = document.activeElement;
    const inAmount = active instanceof HTMLInputElement && active.classList.contains('wapp__swap-amount');
    const caret = inAmount ? active.selectionStart : null;
    renderSwap();
    markDeciding();
    if (inAmount) {
      const again = swapPanel.querySelector<HTMLInputElement>('.wapp__swap-amount');
      if (again) {
        again.focus();
        if (caret !== null) again.setSelectionRange(caret, caret);
      }
    }
    // Whenever everything needed for a price is in place and none has been asked for, ask: the amount to receive fills in by
    // itself after any change (a token, a percentage, the wallet connecting), with nothing to press.
    if (s.phase === 'idle' && !s.error && s.from && s.to && s.from.mint !== s.to.mint && rawAmount() !== null && accountFor(s.chain) && autoTimer === undefined) scheduleAuto();
    syncSheet();
    // The checked price on screen is locked (LOCK_MS): it is not read again in the background.
  }

  // ------------------------------------------------------------------ token lists (New Tokens, Markets)

  /** Wallets are looked for by themselves the first time the connect box is shown. */
  let evmAutoFound = false;
  const market = new GeckoMarket();

  /** The lists come from Aretia's server, which fetches them once for everyone; if that is unreachable the page asks the source itself. */
  async function loadList(q: { kind: MarketKind; chain: '' | ChainId; window: MarketWindow }, onOld?: (at: number) => void): Promise<MarketRow[]> {
    try {
      const res = await fetch(`/api/swings-market?kind=${q.kind}&chain=${q.chain}&window=${q.window}&recent=1`);
      if (res.ok) {
        const body = (await res.json()) as { rows?: MarketRow[]; stale?: boolean; at?: number };
        // The server's own copy is old because the source is refusing: a list that is minutes old beats an empty page, and the page says how old.
        if (Array.isArray(body.rows) && body.rows.length > 0) {
          if (body.stale === true && typeof body.at === 'number' && onOld) onOld(body.at);
          return body.rows;
        }
        if (Array.isArray(body.rows) && body.stale !== true) return body.rows;
      }
    } catch {
      // fall through to the direct request
    }
    return market.loadRecent(q);
  }

  /**
   * A page opened straight on a token (a refresh, a shared link) reads that token first: the Discover list behind it and the new-token pill
   * wait until the token page is up, or four seconds at most, so they do not hold up its chart and swap box (owner 2026-12-24).
   */
  let releaseQuiet: () => void = () => undefined;
  const quiet: Promise<void> =
    typeof location !== 'undefined' && (/^\/wallet\/[a-z]+\/[A-Za-z0-9]+\/?$/.test(location.pathname) || /^#\/swings\/[a-z]+\/./.test(location.hash))
      ? new Promise<void>((r) => {
          releaseQuiet = r;
          setTimeout(r, 4000);
        })
      : Promise.resolve();

  function tokenBrowser(target: HTMLElement) {
    // One list for everything trading: what is busy now, plus the tokens Aretia itself has just detected. Every row carries
    // Aretia's rating and the burned-liquidity padlock where Aretia has checked the token.
    type Kind = MarketKind | 'new' | 'favourites' | 'rising' | 'liquidity';
    /** The tabs that rank the same live list by a rule of their own. Rising reads the Trending feed and ranks it by buyer growth. */
    const isRanked = (k: Kind): k is 'trending' | 'top' | 'gainers' | 'rising' => k === 'trending' || k === 'top' || k === 'gainers' || k === 'rising';
    // The list opens on Gainers, the biggest price rises (each row is a real token with a real number; the tabs beside it show every other view).
    // asset: Tokens (the lists below) or Stocks (tokenised shares, a fixed checked list: market/stocks.ts). Perps is a page of its own.
    const m = { kind: 'liquidity' as Kind, window: 'h24' as MarketWindow, chain: '' as '' | ChainId, asset: 'tokens' as 'tokens' | 'perps' | 'stocks' };
    /** Stocks: every one, or only those up (or down) over 24 hours. */
    let stockFilter: 'all' | 'gainers' | 'losers' = 'all';
    /** The perps list (walletPerpsInline.ts), kept while Perps stays chosen so a redraw does not reload it. */
    let perpsEl: HTMLElement | null = null;
    /** A finger on Discover's new-tokens card (its row of recent tokens) holds redraws back, so the card is not swapped mid-touch. */
    let islandTouched = false;
    /**
     * The island itself, held here once found. Looking it up on the page each time lost it for good: a redraw that had already
     * thrown away the old card (with the island inside) found nothing, and the card stayed empty on Discover.
     */
    let islandEl: HTMLElement | null = null;
    /** Where the network logos (data-rail) live in the page, so they can go back after sitting under the card on phone Discover. */
    let railHome: { parent: HTMLElement | null; next: ChildNode | null } | null = null;
    let railRef: HTMLElement | null = null;
    const railNode = (): HTMLElement | null => (railRef ??= document.querySelector<HTMLElement>('[data-rail]'));
    const restoreRail = (): void => {
      const rail = railNode();
      if (!rail || !railHome?.parent || rail.parentElement === railHome.parent) return;
      const next = railHome.next && railHome.next.parentNode === railHome.parent ? railHome.next : null;
      railHome.parent.insertBefore(rail, next);
    };
    // Leaving Discover (another page, or the Swap page that also shows the logos) puts them back in their own place.
    window.addEventListener('hashchange', () => {
      if (!/^#\/?swings/.test(hashNow())) restoreRail();
    });
    /** Stocks read ahead, per network ('' is every network). */
    const stockCache = new Map<'' | ChainId, MarketRow[]>();
    /** The list shown at the last draw, so a change of Tokens / Perps / Stocks fades the new list in (and a plain refresh does not). */
    let drawnAsset: string | null = null;
    const enterAsset = (): boolean => {
      const changed = drawnAsset !== null && drawnAsset !== m.asset;
      drawnAsset = m.asset;
      return changed;
    };
    const f = { age: '0', liquidity: loadMinLiquidity(browserStorage()), risk: '', hideRisky: true, bullish: false };
    /** The age limit was set by opening New, not chosen by the person, so leaving New takes it off again. */
    let autoAge = false;
    let rows: MarketRow[] | null = null;
    const records = new Map<string, TokenRecord>();
    // Aretia's own new-token list opens with the newest first; the other lists keep their ranking until a column is chosen.
    const startSort = (): TableState => (m.kind === 'new' ? { key: 'age', dir: 'asc' } : { key: null, dir: 'desc' });
    let tsort: TableState = startSort();
    let pageNo = 1;
    /** Rows per page, kept in this browser. */
    let pageSize = loadPageSize(browserStorage());
    /** Set while the list on screen is one page of Aretia's own index (paged by the server); null when it is the outside feed's list. */
    let ix: IndexPage | null = null;
    /** A column the person sorted by that the server can sort the whole list by. */
    let ixSort: { kind: Kind; sort: IndexSort; dir: 'asc' | 'desc'; window?: IndexWindow } | null = null;
    let error: string | null = null;
    let loading = false;
    /** True while a list chosen by the person is still gathering all its tokens: the list is not drawn half full, a loading state with a count is. */
    let gathering = false;
    let gatherCount = 0;
    let gatherDrawnAt = 0;
    /** When the list on screen was saved, while it stands in for a list that is still loading (null otherwise). */
    let previewAt: number | null = null;
    /** The key a network's list is saved under for the next visit. Kept apart from the older "last good list" copies. */
    const previewKey = (): string => listKey({ kind: `fast-${m.kind}`, chain: m.chain, window: m.window, page: 0 });
    /** Every list but Favourites (read from the person's own list) is kept on the device, the all-networks board included, so a refresh
     *  or a new visit shows the last list at once while the fresh one is gathered. */
    const previewable = (): boolean => m.asset === 'tokens' && m.kind !== 'favourites';
    /** When the list on screen was loaded, if it is the last saved one because the market service could not be reached. */
    let staleAt: number | null = null;
    /** The list on screen is Aretia's own market index, because the outside market service has nothing right now. */
    let fromIndex = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let page = false;
    /** Leaves the open token page for the list (set while one is open). */
    let leave: (() => void) | null = null;
    const tokenPage = createTokenPage();
    // A finger landing on a token row starts reading that token at once (its pool, numbers and the chart library), so the page that
    // the tap opens a moment later is usually ready. Rows carry their key as "chain:address" (tableRowKey).
    const warmed = new Set<string>();
    target.addEventListener(
      'pointerdown',
      (e) => {
        const k = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-k]')?.dataset.k;
        if (!k || warmed.has(k)) return;
        const at = k.indexOf(':');
        const chain = k.slice(0, at) as ChainId;
        if (at < 1 || !(chain in CHAINS)) return;
        warmed.add(k);
        setTimeout(() => warmed.delete(k), 15_000);
        tokenPage.prefetch(chain, k.slice(at + 1));
        // The swap box's on-chain check of the token, so it fills the moment the page opens.
        void describeToken(chain, { mint: k.slice(at + 1), symbol: '', name: '', decimals: 0, icon: null, verified: null }).catch(() => undefined);
      },
      { passive: true, capture: true },
    );
    // The chart library is a few hundred kilobytes: it is fetched in the background once a page with charts is opened (Markets, a token,
    // Swap), not on Home, so it does not slow the first screen.
    const warmChart = (): void => {
      if (/^#\/(swings|favourites|swap|token|perps)/.test(hashNow())) {
        preloadChartingLibrary();
        window.removeEventListener('hashchange', warmChart);
      }
    };
    warmChart();
    window.addEventListener('hashchange', warmChart);
    let seq = 0;
    const rowKey = (chain: ChainId, address: string): string => `${chain}:${chain === 'solana' ? address : address.toLowerCase()}`;
    let tableEl: HTMLElement | null = null;
    /** The all-networks list (the Aretia mark) is the board: four network columns. A single network chosen from the rail keeps the table. */
    let fourthChain: FourthChain = 'robinhood';
    /** The tokens that only fill up a short column (keys), as opposed to the tab's own. */
    let boardFill = new Set<string>();
    /** When the overview cards' sample was last asked for, so a failing read is not repeated at every redraw. */
    let sampleTriedAt = 0;
    // Asked for at once, beside the lists, not after them.
    if (m.chain === '' && window.matchMedia('(min-width: 1081px)').matches) void fetchMarketIntel('', Date.now());
    /** The board on screen, so live numbers can be written into its cards. */
    let boardEl: HTMLElement | null = null;
    let stopBoardWatch: (() => void) | null = null;
    let stopCapWatch: (() => void) | null = null;
    let stopPricePoll: (() => void) | null = null;
    /** Where each column was scrolled to before a redraw, so a refresh does not send it back to the top. */
    let boardScroll: Map<string, number> | null = null;
    // Live numbers: the pools on screen are named to the stream, and what it sends is applied to the rows in place. If the stream is
    // off or unreachable nothing changes: the list's own refresh below keeps it current.
    let liveRows = new Map<string, MarketRow>();
    // The price of every pool on screen is also read from the chain (one request per network for all of them), twice a second or so: the index
    // stream above only sends what the index has written, a few seconds behind. While a chain price is fresh, the stream does not move the price.
    let chainRows = new Map<string, MarketRow>();
    const chainLast = new Map<string, { at: number; usd: number }>();
    void loadAretiaChecks();
    // Read as often as Solana makes a block (0.4 s); each network is read at most once per block of its own (BLOCK_MS in chainBoard.ts).
    // The list is drawn early, while another page is on screen, so it is ready when opened; nothing is read for it until then.
    const offscreen = (): boolean => document.hidden || !target.isConnected || target.getClientRects().length === 0 || !!page;
    const chainBoard = createBoardFeed({
      everyMs: 400,
      isHidden: offscreen,
      onPrices: (list) => {
        const changed: MarketRow[] = [];
        const before = new Map<string, MarketRow>();
        const now = Date.now();
        for (const c of list) {
          const r = chainRows.get(c.key);
          if (!r) continue;
          chainLast.set(c.key, { at: now, usd: c.usd });
          if (r.priceUsd === c.usd) continue;
          before.set(tableRowKey(r), { ...r });
          const cap = capAtPrice(r, c.usd);
          r.priceUsd = c.usd;
          if (r.capIsFdv === true && cap !== null) r.capUsd = cap;
          delete r.priceFromReserves;
          changed.push(r);
        }
        if (changed.length > 0 && tableEl?.isConnected) updateLiveCells(tableEl, changed, before);
      },
    });
    const live = createLiveStream({
      url: String(import.meta.env.PUBLIC_MARKET_STREAM_URL ?? 'https://data.aretiafinance.org/stream'),
      onUpdates: (list: LiveUpdate[]) => {
        const now = Date.now();
        const changed: MarketRow[] = [];
        const before = new Map<string, MarketRow>();
        for (const u of list) {
          const r = liveRows.get(u.key);
          if (!r) continue;
          before.set(tableRowKey(r), { ...r });
          const c = chainLast.get(u.key);
          const next = applyLive(r, c && now - c.at < 3_000 ? { ...u, p_usd: c.usd, rp: c.usd } : u, now);
          for (const k of Object.keys(r)) if (!(k in next)) delete (r as unknown as Record<string, unknown>)[k];
          Object.assign(r, next);
          changed.push(r);
        }
        if (changed.length > 0 && tableEl?.isConnected) updateLiveCells(tableEl, changed, before);
        if (changed.length > 0 && boardEl?.isConnected) updateBoardCards(boardEl, changed, before);
      },
    });
    document.addEventListener('visibilitychange', () => live.visibility());
    // The Aretia check list arrives after the first list is drawn: draw again so the checks appear beside the names.
    onAretiaChecks(() => {
      if (!page && rows !== null) draw();
    });
    /** Names the rows of the table just drawn to the stream. Only rows read from Aretia's index have live numbers. */
    const watchRows = (shown: readonly MarketRow[]): void => {
      liveRows = new Map(shown.filter((r) => r.source === 'index' && r.pool).map((r) => [`${r.chain}:${r.chain === 'solana' ? r.pool : r.pool.toLowerCase()}`, r]));
      live.setKeys([...liveRows.keys()]);
      const priced = shown.filter((r) => r.pool && r.address);
      chainRows = new Map(priced.map((r) => [boardKey(r.chain, r.pool), r]));
      for (const k of [...chainLast.keys()]) if (!chainRows.has(k)) chainLast.delete(k);
      chainBoard.setPools(priced.map((r) => ({ chain: r.chain, pool: r.pool, address: r.address })));
    };
    // When this page is not the one on screen, the stream is not needed.
    setInterval(() => {
      if (target.hidden || !target.isConnected || page) {
        live.setKeys([]);
        chainBoard.setPools([]);
      }
    }, 5_000);
    /** True while the sidebar's Favourites page is showing this list. */
    let favPage = false;
    alertsChanged = () => {
      if (m.kind === 'favourites' && !page) draw();
    };

    /** Aretia's on-chain check of one row's token, shared with the list, the side panel and the swap screen through one memory. */
    async function assessRow(row: MarketRow): Promise<TokenRisk | null> {
      const known = riskMemory.get(row.chain, row.address);
      if (known) return known.risk;
      const risk = await (await liveEngine()).assessTokenSafety(row.chain, row.address, marketFactsOf(row));
      riskMemory.set(row.chain, row.address, risk);
      return risk;
    }

    /** The list's own checks wait while it is off screen, so they do not compete with the page that is (Home, at start-up). */
    const whenShown = async (): Promise<void> => {
      while (offscreen()) await new Promise((w) => setTimeout(w, 1_000));
    };
    // Every row shows a rating at once (its market reading) and gets the full on-chain one as each check finishes.
    const ratings = createRatingQueue({
      assess: async (row) => {
        await whenShown();
        return assessRow(row);
      },
      onChange: () => {
        const current = rows ?? [];
        const changed = ratings.sync(current);
        if (page) return;
        // With a risk filter on, a changed rating can change which rows belong in the list. On the board a card that has just been rated risky is taken
        // out in place: drawing the whole board for every check that finishes (hundreds of them) kept it redrawing about once a second, which made the
        // page heavy, sent columns back to the top and stopped the once-a-second price refresh from ever starting.
        if ((f.hideRisky || f.risk) && changed.length > 0) {
          if (boardEl?.isConnected && !f.risk) {
            const risky = changed.filter((r) => r.risk?.status === 'high' || r.risk?.status === 'restricted').map((r) => tableRowKey(r));
            if (risky.length > 0) hideBoardCards(boardEl, risky);
            return;
          }
          return draw();
        }
        if (tableEl) updateRatingCells(tableEl, current, ratings.stateOf);
      },
    });

    // Which pools have their liquidity locked (burned), worked out in the page for the rows on screen. A padlock appears as each is proven.
    const locks = createLockQueue({
      storage: browserStorage(),
      check: async (row) => {
        await whenShown();
        const lock = await checkLock(row.chain, row.pool, { ...(CHAINS[row.chain].kind === 'evm' ? { evm: publicRead(row.chain) } : { sol: rpcCall }) }, Date.now());
        // Under the bar is still an answer ("no lock found", with the share burned); only a pool of a kind Aretia cannot read gives none.
        if (!lock) return null;
        if (lock.pct < LOCK_MIN_PCT) return { pct: lock.pct, kind: 'burned' as const, until: null };
        return lock.kind === 'time-locked' ? { pct: lock.pct, kind: 'time-locked' as const, until: lock.until, by: lock.by } : { pct: lock.pct, kind: 'burned' as const, until: null };
      },
      onChange: () => {
        const current = rows ?? [];
        const marked = locks.sync(current);
        if (marked.length === 0 || page) return;
        if (tableEl) updateLiquidityCells(tableEl, marked);
        // The panel shows the same padlock for the token it is describing.
        const sel = panel.selectedKey();
        const selected = sel === null ? null : current.find((r) => tableRowKey(r) === sel);
        if (selected && marked.includes(selected)) panel.show(selected);
      },
    });
    /** Every list goes through both: a rating for each row, and a padlock where the liquidity is shown to be locked. */
    // A whole list only gets the lock answers already known; the rows on screen are the ones checked (locks.rate(shown) where the table is drawn).
    const rateRows = (list: readonly MarketRow[]): MarketRow[] => locks.know(ratings.rate(list));

    const panel = createMarketPanel({
      assess: assessRow,
      isFavourite: (r) => favourites.has(r.chain, r.address),
      toggleFavourite: (r) => toggleFavourite(r),
      openChart: (r) => openRow(r),
      swapFor: (r) => swapHandler(r),
      mountSwap: (host, r) => embedSwap(host, r, records.get(rowKey(r.chain, r.address))),
      profileSigner: (family) => signerFor(family),
    });
    refreshDockedSwap = () => panel.refresh();
    // The panel is a bar docked to the right edge of the wallet on a wide screen, and hidden on a narrow one, where a row opens the full token page instead.
    (document.querySelector<HTMLElement>('[data-wapp]') ?? target).append(panel.element);
    const panelShown = (): boolean => panel.element.isConnected && panel.element.offsetParent !== null;
    /** The token the person chose goes into the address bar, so the link they copy names it and opens it again. */
    function userPick(r: MarketRow): void {
      if (!favPage && isMarketsHash(hashNow())) window.history.replaceState(window.history.state, '', walletTokenPath(r.chain, r.address));
      pick(r);
    }

    /** A token picked from a list opens the whole page: its chart and trades, with the numbers and the swap beside them. */
    function pick(r: MarketRow): void {
      openRow(r);
    }

    /** What Aretia's own index holds for this list and network (its busiest, then its newest markets), ranked for the tab. Empty when it has nothing. */
    async function indexStandIn(kind: 'trending' | 'top' | 'gainers', chain: '' | ChainId, window: MarketWindow): Promise<MarketRow[]> {
      try {
        const [listed, pages] = await Promise.all([fetchNativeList(kind, chain, window, Date.now(), undefined, 1).catch(() => null), fetchIndexedPages(chain, Date.now(), { max: 300 }).catch(() => [] as MarketRow[])]);
        return rankIndexRows(kind, window, mergeIndexRows(listed ?? [], pages));
      } catch {
        return [];
      }
    }

    /** One page of the index; a page it answered with an error (it does so briefly under load) is asked once more. */
    const keptStore = ((): Storage | null => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })();
    // A slow or failed index answer falls back to the last good copy of the same list seen in this browser, so a network's column is never emptied by it.
    const indexPageRetry = async (req: Parameters<typeof fetchIndexPage>[0]): Promise<IndexPage | null> =>
      indexPageOrLastGood(req, async (r) => (await fetchIndexPage(r)) ?? (await new Promise((w) => setTimeout(w, 500)), fetchIndexPage(r)), keptStore);
    /** The fill that last reached the screen, kept across refreshes. */
    let lastFillRows: MarketRow[] = [];
    /** When the fill was last read: the most liquid pools change slowly, so it is not read again at every half-minute refresh. */
    let lastFillAt = 0;
    /**
     * A tab such as Gainers can hold fewer than 100 tokens on a quiet network. Such a column is filled up with that network's most liquid tokens, listed
     * after the tab's own under a divider. A network counts by its different symbols (a symbol is listed once per network), and the liquidity list is read
     * eight pages deep because it lists pools, so one token fills several places. Read after the board is drawn; asked again twice if the index refused.
     */
    /**
     * The all-tokens list's deeper pages. Each network is read on its own, one page after another (five requests at a time in all, not forty-five),
     * a page the index refused is asked again after a pause, and what has come in is laid on the board after every few pages, so a slow or failing
     * network (Solana's pages are the heaviest) shows what it has and carries on, while the others are not held back. Kept five minutes per network.
     */
    const deepByChain = new Map<ChainId, { at: number; rows: MarketRow[]; done: boolean }>();
    let lastDeepRows: MarketRow[] = [];
    /** The pages after the three read at first: up to about a thousand pools a network, further while the index has them. */
    // Speed (2026-12-15): one page a network draws the board; the rest come after it is on screen.
    const DEEP_FIRST = 2;
    const DEEP_LAST = 14;
    const deepRows = (): MarketRow[] => [...deepByChain.values()].flatMap((d) => d.rows);
    async function deepenChain(mine: number, base: MarketRow[], c: ChainId, lay: () => void): Promise<void> {
      const held = deepByChain.get(c);
      if (held && held.done && Date.now() - held.at < 300_000) return;
      const mineRows: MarketRow[] = [];
      const have = new Set(base.map((r) => rowKey(r.chain, r.address)));
      let done = true;
      for (let p = DEEP_FIRST; p <= DEEP_LAST; p++) {
        if (mine !== seq || m.chain !== '' || m.kind !== 'liquidity') return;
        const req = { kind: 'liquidity' as const, chain: c, window: m.window, page: p, size: BOARD_PAGE_SIZE, minLiquidityUsd: Number(f.liquidity), maxAgeHours: autoAge ? 0 : Number(f.age), bullish: f.bullish };
        let got = await indexPageRetry(req);
        if (!got) {
          await new Promise((r) => setTimeout(r, 2500));
          got = await indexPageRetry(req);
        }
        if (!got) {
          done = false;
          break;
        }
        // A page past the network's end is answered with its last page: stop there.
        if (got.page < p) break;
        for (const r of got.rows) {
          const k = rowKey(r.chain, r.address);
          if (have.has(k)) continue;
          have.add(k);
          mineRows.push(r);
        }
        deepByChain.set(c, { at: Date.now(), rows: [...mineRows], done: false });
        if ((p - DEEP_FIRST) % 3 === 2) lay();
        if (p >= got.pages) break;
      }
      deepByChain.set(c, { at: Date.now(), rows: mineRows, done });
      lay();
    }
    async function deepenBoard(mine: number, base: MarketRow[], chains: readonly ChainId[]): Promise<void> {
      const lay = (): void => {
        if (mine !== seq || m.chain !== '' || m.kind !== 'liquidity') return;
        lastDeepRows = deepRows();
        boardFill = new Set();
        rows = rateRows([...base, ...lastDeepRows]);
        if (!page) draw();
      };
      await new Promise((r) => setTimeout(r, 4000));
      await Promise.all(chains.map((c) => deepenChain(mine, base, c, lay)));
    }
    async function fillBoard(mine: number, base: MarketRow[], chains: readonly ChainId[], attempt: number): Promise<void> {
      if (m.kind === 'liquidity') return deepenBoard(mine, base, chains);
      const symbols = new Map<ChainId, Set<string>>();
      for (const r of base) symbols.set(r.chain, (symbols.get(r.chain) ?? new Set<string>()).add(r.symbol.trim().toUpperCase()));
      const short = chains.filter((c) => (symbols.get(c)?.size ?? 0) < BOARD_FILL_TO);
      if (short.length === 0) {
        lastFillRows = [];
        return;
      }
      if (lastFillRows.length > 0 && Date.now() - lastFillAt < 300_000) return;
      const pages = await Promise.all(short.flatMap((c) => [1, 2, 3, 4, 5, 6, 7, 8].map((p) => indexPageRetry({ kind: 'liquidity', chain: c, window: m.window, page: p, size: BOARD_PAGE_SIZE, minLiquidityUsd: Number(f.liquidity) }))));
      if (mine !== seq || m.chain !== '' || m.kind === 'favourites') return;
      if (pages.every((g) => g === null)) {
        if (attempt < 2) setTimeout(() => void fillBoard(mine, base, chains, attempt + 1), 3000 * (attempt + 1));
        return;
      }
      const have = new Set(base.map((r) => rowKey(r.chain, r.address)));
      const fill: MarketRow[] = [];
      for (const g of pages) {
        for (const r of g?.rows ?? []) {
          const k = rowKey(r.chain, r.address);
          if (have.has(k)) continue;
          have.add(k);
          fill.push(r);
        }
      }
      lastFillRows = fill;
      lastFillAt = Date.now();
      boardFill = new Set(fill.map((r) => rowKey(r.chain, r.address)));
      rows = rateRows([...base, ...fill]);
      if (!page) draw();
    }
    function setAsset(a: 'tokens' | 'perps' | 'stocks'): void {
      m.asset = a;
      perpsEl = null;
      stockFilter = 'all';
      if (favPage) {
        favPage = false;
        m.kind = 'liquidity';
        location.hash = '#/swings';
      }
      tsort = startSort();
      pageNo = 1;
      rows = null;
      void load();
    }
    async function load(silent = false): Promise<void> {
      const mine = ++seq;
      // Perps are read alongside the token lists, so the Perps tab shows them at once instead of a loading state.
      if (!silent) {
        void preloadPerps().catch(() => undefined);
      }
      clearTimeout(retryTimer);
      if (m.kind === 'new' || m.kind === 'favourites') staleAt = null;
      if (!silent) {
        failures = 0;
        loading = true;
        gathering = m.asset === 'tokens' && isRanked(m.kind);
        gatherCount = 0;
        error = null;
        // The last list this person saw for this view is drawn at once, marked as such, while the full list is gathered.
        previewAt = null;
        if (rows === null && previewable()) {
          const kept = readList(browserStorage(), previewKey(), Date.now());
          if (kept && kept.rows.length > 0) {
            rows = rateRows(kept.rows);
            previewAt = kept.at;
          }
        }
        draw();
      }
      if (m.asset === 'perps') {
        // Perps load inside their own list (walletPerpsInline.ts).
        gathering = false;
        loading = false;
        error = null;
        rows = [];
        previewAt = null;
        if (!silent) draw();
        return;
      }
      if (m.asset === 'stocks') {
        gathering = false;
        // Stocks read earlier (with the token lists) are on screen at once; the fresh read replaces them.
        const early = stockCache.get(m.chain);
        if (rows === null && early) {
          rows = rateRows(early);
          loading = false;
          draw();
        }
        try {
          const got = await stockRows(m.chain);
          stockCache.set(m.chain, got);
          if (mine !== seq) return;
          rows = rateRows(got);
          error = null;
        } catch (e) {
          if (mine !== seq) return;
          if (!silent || rows === null) error = e instanceof Error ? e.message : 'The stocks list is unavailable right now.';
        }
        loading = false;
        previewAt = null;
        if (silent && page) return;
        draw();
        return;
      }
      try {
        const wantsIndex = m.kind !== 'favourites' && m.kind !== 'rising' && indexCovers(m.chain);
        const sorted = ixSort && ixSort.kind === m.kind ? ixSort : null;
        // The board asks the index for each network on its own, two pages of 100 together, so every column starts with a hundred tokens or more
        // (a single list for all networks would be filled by whichever network is busiest). One network chosen from the rail asks for that one.
        const boardChains: readonly ChainId[] = BOARD_CHAINS;
        const boardMode = wantsIndex && m.chain === '';
        const boardPages = boardMode
          ? await Promise.all(
              boardChains.flatMap((c) =>
                (m.kind === 'liquidity' ? [1] : [1, 2]).map((p) => indexPageRetry({ kind: m.kind as 'trending' | 'top' | 'gainers' | 'new' | 'liquidity', chain: c, window: sorted?.window && m.kind !== 'trending' && m.kind !== 'gainers' ? sorted.window : m.window, sort: sorted?.sort, dir: sorted?.dir, page: p, size: BOARD_PAGE_SIZE, minLiquidityUsd: Number(f.liquidity), maxAgeHours: autoAge ? 0 : Number(f.age), bullish: f.bullish })),
              ),
            )
          : null;
        // A page past a network's end is answered with its last page, so the same tokens can come twice: each is kept once, and the count that decides
        // whether a column needs filling is the count of different tokens.
        const seenKeys = new Set<string>();
        const boardRows = boardPages && boardPages.some((g) => g !== null) ? boardPages.flatMap((g) => g?.rows ?? []).filter((r) => (seenKeys.has(rowKey(r.chain, r.address)) ? false : (seenKeys.add(rowKey(r.chain, r.address)), true))) : null;
        boardFill = new Set();
        if (mine !== seq) return;
        const paged: IndexPage | null = wantsIndex && !boardMode
          ? await indexPageRetry({ kind: m.kind as 'trending' | 'top' | 'gainers' | 'new' | 'liquidity', chain: m.chain, window: sorted?.window && m.kind !== 'trending' && m.kind !== 'gainers' ? sorted.window : m.window, sort: sorted?.sort, dir: sorted?.dir, page: pageNo, size: pageSize, minLiquidityUsd: Number(f.liquidity), maxAgeHours: autoAge ? 0 : Number(f.age), bullish: f.bullish })
          : null;
        if (mine !== seq) return;
        ix = paged;
        if (boardRows) {
          staleAt = null;
          fromIndex = false;
          failures = 0;
          // The tab's own tokens are drawn at once. What fills a short column is read after that (below), so a slow or refused request for it never
          // holds the board back; the last fill is kept on screen meanwhile so a refresh does not make a column shrink and grow.
          const baseKeys = new Set(boardRows.map((r) => rowKey(r.chain, r.address)));
          const keptFill = (m.kind === 'liquidity' ? lastDeepRows : lastFillRows).filter((r) => !baseKeys.has(rowKey(r.chain, r.address)));
          boardFill = m.kind === 'liquidity' ? new Set() : new Set(keptFill.map((r) => rowKey(r.chain, r.address)));
          rows = rateRows(keptFill.length > 0 ? [...boardRows, ...keptFill] : boardRows);
          void fillBoard(mine, [...boardRows], boardChains, 0);
        } else if (paged) {
          // Aretia's own index holds enough markets for this list and network: it is the list, paged by the server. The outside feed is not asked.
          staleAt = null;
          fromIndex = false;
          failures = 0;
          pageNo = paged.page;
          rows = rateRows(paged.rows);
        } else if (m.kind === 'new') {
          const q = new URLSearchParams();
          if (m.chain) q.set('chain', m.chain);
          if (f.age !== '0') q.set('maxAgeHours', f.age);
          if (f.liquidity !== '0') q.set('minLiquidityUsd', f.liquidity);
          if (f.risk) q.set('risk', f.risk);
          // Asking for high-risk tokens on purpose overrides the hide switch.
          if (f.hideRisky && f.risk !== 'high' && f.risk !== 'restricted') q.set('hideRisky', '1');
          q.set('sort', 'newest');
          q.set('limit', '500');
          const res = await fetch(`/api/swings-tokens?${q}`);
          const body = (await res.json().catch(() => null)) as { tokens?: TokenRecord[]; message?: string } | null;
          if (mine !== seq) return;
          if (!res.ok) throw new Error(body?.message ?? 'Token discovery is unavailable right now.');
          // An answer that is not our JSON shape (an error page, a missing endpoint) must not read as "no tokens".
          if (!body || !Array.isArray(body.tokens)) throw new Error('Token discovery is unavailable right now.');
          const recs = body.tokens;
          let filled = await rowsFromRecords(recs);
          if (mine !== seq) return;
          // Aretia's own registry can hold fewer than 100 matching tokens on a quiet network; the newest pools of the market feed fill the list up.
          if (filled.length < RECENT_MIN) {
            const extra = await loadList({ kind: 'new', chain: m.chain, window: m.window }).catch(() => [] as MarketRow[]);
            if (mine !== seq) return;
            const have = new Set(filled.map((r) => rowKey(r.chain, r.address)));
            filled = [...filled, ...extra.filter((r) => !have.has(rowKey(r.chain, r.address)))];
          }
          records.clear();
          for (const r of recs) records.set(rowKey(r.ref.chain, r.ref.address), r);
          rows = rateRows(filled);
          // The index's markets for this chain are added to New as well, de-duplicated.
          void addIndexRows(mine);
        } else if (m.kind === 'favourites') {
          // Favourites are one list, whichever network each token is on.
          const favs = favourites.list();
          const got = await rowsFromFavourites(favs);
          if (mine !== seq) return;
          const rated = applyRatings(got, await fetchRatings(got));
          if (mine !== seq) return;
          rows = rateRows(rated);
        } else {
          const q = { kind: m.kind === 'rising' ? ('trending' as const) : m.kind === 'liquidity' ? ('top' as const) : m.kind, chain: m.chain, window: m.window };
          const key = listKey({ ...q, page: 0 });
          let got: MarketRow[];
          try {
            fromIndex = false;
            let serverOld: number | null = null;
            got = await loadList(q, (at) => (serverOld = at));
            if (serverOld === null) saveList(browserStorage(), key, got, Date.now());
            staleAt = serverOld;
            if (serverOld === null) failures = 0;
            // An old copy from the server is shown at once and tried again soon, so the list refreshes by itself when the source recovers.
            if (serverOld !== null) {
              clearTimeout(retryTimer);
              retryTimer = setTimeout(() => {
                if (!document.hidden && m.kind !== 'new' && m.kind !== 'favourites') void load(true);
              }, retryDelayMs(failures++));
            }
          } catch (err) {
            // The market service could not be reached: show the last list that loaded, say how old it is, and keep trying by itself.
            // Aretia's own market index stands in first when it has anything for this network: its rows are read from the chain itself.
            const own = await indexStandIn(q.kind as 'trending' | 'top' | 'gainers', m.chain, m.window);
            const old = own.length > 0 ? null : readList(browserStorage(), key, Date.now());
            clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              if (!document.hidden && m.kind !== 'new' && m.kind !== 'favourites') void load(true);
            }, retryDelayMs(failures++));
            if (own.length > 0) {
              fromIndex = true;
              got = own;
            } else if (!old) throw new Error(`${(err instanceof Error ? err.message : 'The market list is unavailable right now.').replace(/ It may be busy; try again in a minute\.| Try again in a minute\./, '')} Aretia is trying again by itself.`, { cause: err });
            else {
              got = old.rows;
              staleAt = old.at;
            }
          }
          if (mine !== seq) return;
          const rated = applyRatings(got, await fetchRatings(got));
          if (mine !== seq) return;
          rows = rateRows(rated);
          feedRows = rows;
          layDeeper();
          // A list the person chose is shown whole: every token the sources can give within a short wait is gathered first, behind a loading
          // state with a count. What is still coming carries on quietly and joins at the next refresh, never by growing the table on screen.
          if (!silent && isRanked(m.kind)) await gatherAll(mine);
          else void addIndexRows(mine, true);
          if (mine !== seq) return;
        }
        error = null;
      } catch (e) {
        if (mine !== seq) return;
        // A background refresh that fails keeps the table already on screen.
        if (!silent || rows === null) error = e instanceof Error ? e.message : 'The list is unavailable right now.';
      }
      loading = false;
      gathering = false;
      previewAt = null;
      // The finished list is kept (the first page of it) so the next visit to this view opens on it.
      if (!error && staleAt === null && rows !== null && rows.length > 0 && previewable()) saveList(browserStorage(), previewKey(), rows, Date.now());
      // A refresh never redraws over an open token page: moving its chart frame would reload the chart.
      if (silent && page) return;
      draw();
    }

    /** The feed's own list, kept apart so the deeper rows can be laid under it again after every refresh. */
    let feedRows: MarketRow[] | null = null;
    let indexRows: MarketRow[] = [];
    /**
     * The market feed serves about 200 tokens a list at most. Below it go each network's busiest pools, page by page (about a
     * thousand tokens across networks, older and newer together), then Aretia's own index (up to 3000). The deep walk takes a
     * minute or two and carries on across list refreshes; each refresh lays what it has read so far under the fresh feed list.
     */
    /** How long a chosen list waits for all its tokens before it is shown with what has come in. */
    const GATHER_BUDGET_MS = 12_000;
    /** Gathers the feed's, the deep walk's and Aretia's index's tokens for this list together, counting them on the loading state. */
    async function gatherAll(mine: number): Promise<void> {
      const chain = m.chain;
      const progress = (): void => {
        if (mine !== seq || m.chain !== chain) return;
        layDeeper();
        gatherCount = rows?.length ?? gatherCount;
        // The loading state shows the count; it is redrawn a few times a second, not for every page.
        if (gathering && previewAt === null && !page && Date.now() - gatherDrawnAt > 400) {
          gatherDrawnAt = Date.now();
          draw();
        }
      };
      const work = Promise.allSettled([
        fetchIndexedPages(chain, Date.now()).then((got) => {
          indexRows = got;
          progress();
        }),
        fetchDeepRows(chain, Date.now(), { onProgress: progress }),
      ]);
      await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, GATHER_BUDGET_MS))]);
      if (mine !== seq) return;
      layDeeper();
      // The walk carries on after the wait: its rows are laid under the list when it finishes and show at the next refresh.
      void work.then(() => {
        if (mine === seq && m.chain === chain) layDeeper();
      });
    }
    function layDeeper(): void {
      if (feedRows === null || !isRanked(m.kind)) return;
      rows = rateRows(mergeIndexRows(mergeIndexRows(feedRows, deepSnapshot(m.chain)), indexRows));
    }
    async function addIndexRows(mine: number, quiet = false): Promise<void> {
      if (!isRanked(m.kind)) return;
      const chain = m.chain;
      let shown = rows?.length ?? 0;
      const redraw = (): void => {
        if (mine !== seq || m.chain !== chain) return;
        layDeeper();
        shown = rows?.length ?? shown;
        // Quiet: the rows join the list but nothing is redrawn under the reader; the next refresh shows them.
        if (!quiet && !page) draw();
      };
      try {
        void fetchIndexedPages(chain, Date.now())
          .then((got) => {
            indexRows = got;
            if (got.length > 0) redraw();
          })
          .catch(() => undefined);
        await fetchDeepRows(chain, Date.now(), {
          onProgress: (got) => {
            // Redrawing the table for every page would make it jump; wait until about 150 more tokens have come in.
            if (m.chain === chain && got.length + (feedRows?.length ?? 0) - shown >= 150) redraw();
          },
        });
        redraw();
      } catch {
        // The deeper list is an addition: the feed's list stays as it was.
      }
    }

    /** The rows that pass the filters. Rows Aretia has not rated count as "not enough data", so they are never hidden as risky. */
    /** How many rows only the minimum liquidity keeps off the list (the rest of the filters let them through). */
    let lowHidden = 0;
    let venuePick = '';
    function visible(): MarketRow[] {
      if (m.asset === 'stocks') {
        lowHidden = 0;
        const all = rows ?? [];
        if (stockFilter === 'gainers') return all.filter((r) => (r.change.h24 ?? 0) > 0).sort((a, b) => (b.change.h24 ?? 0) - (a.change.h24 ?? 0));
        if (stockFilter === 'losers') return all.filter((r) => (r.change.h24 ?? 0) < 0).sort((a, b) => (a.change.h24 ?? 0) - (b.change.h24 ?? 0));
        return [...all];
      }
      const pass = (r: MarketRow, withAge: boolean, withLiquidity = true): boolean => {
        if (venuePick && m.kind !== 'favourites' && !(r.venue ?? '').toLowerCase().replace(/[\s.]/g, '').includes(venuePick)) return false;
        // A token whose price has gone to nothing is never listed, on any network (a star on Favourites keeps it there).
        if (m.kind !== 'favourites' && isDeadMarket(r)) return false;
        // A page of Aretia's index already holds only what clears the liquidity and age filters: the server applied them to the whole list, so the counts are right.
        if (withLiquidity && m.kind !== 'favourites' && !ix && !clearsMinLiquidity(r.liquidityUsd, f.liquidity)) return false;
        if (withAge && !ix && f.age !== '0' && (r.ageMs === null || r.ageMs > Number(f.age) * 3_600_000)) return false;
        const st = r.risk?.status ?? 'unknown';
        if (f.hideRisky && f.risk !== 'high' && f.risk !== 'restricted' && (st === 'high' || st === 'restricted')) return false;
        // Tokens that name themselves as fakes, and thin pools with an impossible day (src/swings/market/junk.ts); a star keeps one listed.
        if (HIDDEN_ON_SCREENS.has(r.chain)) return false;
        if (f.hideRisky && m.kind !== 'favourites' && !f.risk && looksJunk(r)) return false;
        if (f.risk && st !== f.risk) return false;
        // "Bullish only" is a filter the person turned on, with its rule written on the page (market/bullish.ts).
        if (f.bullish && m.kind !== 'favourites' && !isBullish(r)) return false;
        return true;
      };
      const all = rows ?? [];
      lowHidden = m.kind === 'favourites' ? 0 : all.filter((r) => pass(r, true, false) && !pass(r, true)).length;
      const strict = all.filter((r) => pass(r, true));
      // The 24-hour limit was applied by opening New, not chosen: where fewer than 100 tokens are that young, the newest 100 are shown instead.
      // A symbol is listed once per network (a favourites list is the person's own and is left alone).
      const once = <T extends MarketRow>(l: readonly T[]): T[] => (m.kind === 'favourites' ? [...l] : dedupeBySymbol(l));
      if (ix) return once(strict);
      if (autoAge && strict.length < RECENT_MIN) return once(all.filter((r) => pass(r, false)).sort((a, b) => (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity))).slice(0, RECENT_MIN);
      // Trending, Top and Gainers put what clears their bar in the chosen window first, best first; the rest follow.
      if (isRanked(m.kind)) {
        const ranked = modeRows(m.kind, m.window, strict);
        return once(ranked.rows);
      }
      return once(strict);
    }

    /** The bar above the lists: 24-hour volume and transactions, and the latest block, read from Aretia's own index. */
    let statsData: MarketStatsDto | null = null;
    let statsHost: HTMLElement | null = null;
    let islandSlotEl: HTMLElement | null = null;
    let statsTimer: ReturnType<typeof setInterval> | undefined;
    /** The strip at the right of the filters on computers: live movers and the person's currency (walletDiscoverExtras.ts). */
    let extras: ExtrasStrip | null = null;
    /** The rows the movers were last picked from: the All list, kept while another list shows. */
    let moverRows: MarketRow[] = [];
    const wideScreen = (): boolean => window.matchMedia('(min-width: 1081px)').matches;
    let watchingSignIn = false;
    function renderStats(): void {
      const host = statsHost;
      if (!host) return;
      // Everything but the island's slot is redrawn; the slot is moved, not rebuilt.
      for (const c of [...host.children]) if (c !== islandSlotEl) c.remove();
      const s = statsFor(statsData, m.chain);
      const blocks = blocksFor(statsData, m.chain);
      host.hidden = s === null && blocks.length === 0;
      if (host.hidden) return;
      const where = m.chain === '' ? 'all networks' : (CHAIN_SHORT[m.chain] ?? m.chain);
      const cell = (label: string, value: string, title: string): HTMLElement => el('div', { class: 'wapp-mt__stat', attrs: { title } }, [el('span', { class: 'wapp__fine', text: label }), el('strong', { text: value })]);
      const scope = `across the ${s?.pools ?? 0} pools Aretia's index has a stored trade for on ${where}. It counts the pools the index follows, with $1,000 or more of liquidity, that pass the same wash-trading checks as the busiest-venues card (so the two add up to one figure), not the whole market.${s && s.excludedPools > 0 ? ` Left out: ${s.excludedPools} pool${s.excludedPools === 1 ? '' : 's'} claiming ${compactUsd(s.excludedVolume24hUsd)} of volume, because a pool trading more than 100 times its own liquidity in a day, trading hundreds of times from a handful of accounts, or whose few accounts each turn its liquidity over several times a day, is wash trading or a broken price.` : ''}${s && s.cappedPools > 0 ? ` ${s.cappedPools} busy pool${s.cappedPools === 1 ? '' : 's'} traded more than 5,000 times, and only the newest 5,000 are counted, so these figures are a floor.` : ''}`;
      host.insertBefore(cell('24H VOLUME', s ? compactUsd(s.volume24hUsd) : '–', `Money traded in the last 24 hours ${scope}`), islandSlotEl?.parentElement === host ? islandSlotEl : null);
      // Computers: the new-tokens island sits in the middle of this bar (owner 2026-12-11), then the day's transactions.
      if (window.matchMedia('(min-width: 1081px)').matches) {
        // One slot, kept across the bar's redraws, so the island is never taken out and put back (it used to jump each refresh).
        islandSlotEl ??= el('div', { class: 'wapp-mt__stat wapp-mt__islandslot', attrs: { 'data-stats-island': '' } });
        const island = document.querySelector<HTMLElement>('[data-wapp-island]');
        if (island && island.parentElement !== islandSlotEl) islandSlotEl.append(island);
        host.append(islandSlotEl);
        window.dispatchEvent(new Event('aretia:island-place'));
      }
      host.append(cell('24H TXNS', s ? `${s.txns24h.toLocaleString('en-US')}${s.cappedPools > 0 ? '+' : ''}` : '–', `Buys plus sells in the last 24 hours ${scope}`));
      if (wideScreen()) host.append(joinCell());
      extras?.update(moverRows);
    }
    async function loadStats(): Promise<void> {
      const got = await fetchMarketStats();
      if (!got) return;
      statsData = got;
      renderStats();
    }
    /** Starts the bar's own refresh: every 20 seconds while this page is on screen, and it stops by itself when the page has gone. */
    function startStats(): void {
      if (statsTimer !== undefined) return;
      if (!watchingSignIn) {
        watchingSignIn = true;
        onSignInChange(renderStats);
      }
      void loadStats();
      statsTimer = setInterval(() => {
        if (!target.isConnected) {
          clearInterval(statsTimer);
          statsTimer = undefined;
          return;
        }
        if (!offscreen()) void loadStats();
      }, 20_000);
    }

    function select(label: string, value: string, options: [string, string][], onChange: (v: string) => void): HTMLElement {
      const sel = el('select', { class: 'wapp__input', attrs: { 'aria-label': label } });
      for (const [v, text] of options) sel.append(el('option', { text, attrs: { value: v } }));
      sel.value = value;
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    }

    function chip(label: string, pressed: boolean, onClick: () => void, title?: string): HTMLElement {
      const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: label, attrs: { type: 'button', 'aria-pressed': String(pressed), ...(title ? { title } : {}) } });
      b.addEventListener('click', onClick);
      return b;
    }

    /** The star on a row: kept on this device at once, and saved to the wallet too when the person is signed in. */
    function toggleFavourite(r: MarketRow): void {
      const fav = { chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon };
      const on = favourites.toggle(fav);
      if (on) {
        alerts.startWatching(r.chain, r.address, r.priceUsd);
        toaster.show({ title: `${r.symbol} added to Watchlist`, detail: `${formatPrice(r.priceUsd)} · 24H ${formatChange(r.change.h24)} · alerts at ±${alerts.pct()}%`, tone: 'info', icon: r.icon });
      } else alerts.stopWatching(r.chain, r.address);
      const session = sessionNow();
      if (session) void account.setFavourite(session, fav, on).catch(() => undefined);
      // Un-starring inside the Favourites list takes the row away.
      if (!on && m.kind === 'favourites') void load(true);
    }

    /** What "swap into this token" does for a row, or null when swaps on its network are switched off. */
    function swapHandler(r: MarketRow): (() => void) | null {
      const rec = records.get(rowKey(r.chain, r.address));
      return isChainEnabled(r.chain)
        ? () => window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon ?? rec?.logo ?? null, decimals: r.decimals ?? rec?.decimals ?? null, liquidityUsd: r.liquidityUsd, priceUsd: r.priceUsd, fresh: false, risk: null } satisfies SearchHit }))
        : null;
    }

    /** A row was clicked: the token page opens in place of the list, with a way back. */
    function openRow(r: MarketRow): void {
      const rec = records.get(rowKey(r.chain, r.address));
      page = true;
      draw();
      target.scrollIntoView({ block: 'start' });
      const back = (): void => {
        leave = null;
        // The address bar goes back to the list, so a copied link opens the list and not the token that was left.
        if (parseMarketsHash(hashNow()) || /^\/wallet\/[a-z]+\/[^/]+\/?$/.test(location.pathname)) window.history.replaceState(window.history.state, '', '/wallet#/swings');
        tokenPage.close();
        page = false;
        draw();
        panel.refresh();
      };
      leave = back;
      void tokenPage.open({
        chain: r.chain,
        address: r.address,
        symbol: r.symbol,
        name: r.name,
        icon: r.icon ?? rec?.logo ?? null,
        onSwap: swapHandler(r),
        mountSwap: (host, side) => embedSwap(host, r, rec, side),
        holding: () => {
          if (r.chain !== 'solana') {
            const a = r.address.toLowerCase();
            const e = (host.getEvmHoldings?.() ?? []).find((x) => x.chain === r.chain && x.address.toLowerCase() === a);
            return e ? { amount: e.amount } : null;
          }
          const h = (host.getHoldings() ?? []).find((x) => x.mint === r.address);
          return h ? { amount: h.amount } : null;
        },
        favourite: { on: () => favourites.has(r.chain, r.address), toggle: () => toggleFavourite(r) },
        unmountSwap: releaseSwap,
        launched: tokenOrigin(r.chain, r.address)?.startsWith('#/launchbox') ?? false,
        onBack: () => {
          const from = tokenOrigin(r.chain, r.address);
          if (from) location.hash = from;
          else back();
        },
      });
    }

    /** A filter that changes which tokens Aretia's own list asks for goes back to the server; the others are applied here. */
    const refilter = (): void => {
      pageNo = 1;
      if (m.kind === 'new' || ix) void load();
      else draw();
    };

    let lastDrawAt = 0;
    let drawTimer: ReturnType<typeof setTimeout> | undefined;
    /** What the board on screen was drawn from: going back to Discover with the same list does not build it all again. */
    let drawnFrom: { rows: MarketRow[] | null; key: string } | null = null;
    const drawKey = (): string => JSON.stringify([m.kind, m.asset, favPage, pageNo, pageSize, tsort, f, window.matchMedia('(max-width: 720px)').matches]);
    function draw(): void {
      // The docked panel steps aside while a full token page is open.
      // The docked side panel is not shown: a click on a token opens its page (chart, trades, numbers and pool details) instead.
      panel.element.hidden = true;
      if (page) {
        // Taking a chart frame out of the page and putting it back reloads it, so an open token page is left exactly as it is.
        if (target.firstElementChild !== tokenPage.element || target.childElementCount !== 1) target.replaceChildren(tokenPage.element);
        return;
      }
      // A finger is swiping a card: the list is redrawn once it lets go, so the card is not thrown away mid-drag (stocks refresh often).
      if (swipeInProgress() || islandTouched) {
        clearTimeout(drawTimer);
        drawTimer = setTimeout(draw, 250);
        return;
      }
      // The board is large, so redraws that come one on top of another (the fill arriving, pictures found, a refresh) are joined into one a moment later.
      if (boardEl?.isConnected && Date.now() - lastDrawAt < 700) {
        clearTimeout(drawTimer);
        drawTimer = setTimeout(draw, 700 - (Date.now() - lastDrawAt) + 20);
        return;
      }
      lastDrawAt = Date.now();
      drawnFrom = { rows, key: drawKey() };
      // Where each column is scrolled to is read now, before the old board is taken out of the page, and put back on the new one.
      boardScroll = boardEl?.isConnected ? new Map([...boardEl.querySelectorAll<HTMLElement>('.wapp-bd__col')].map((c) => [c.dataset.chain ?? '', c.querySelector('.wapp-bd__list')?.scrollTop ?? 0])) : null;
      // The page's own scroll too: while the old card is out the page is short, and the browser pulled the reader back to the top on
      // every redraw (several while a long list loads). The height is held until the new card is in, then the scroll is put back.
      const pageY = window.scrollY;
      const holdH = target.offsetHeight;
      if (pageY > 0 && holdH > 0) target.style.minHeight = `${holdH}px`;
      for (const child of [...target.children]) child.remove();
      const card = el('div', { class: 'wapp__card wapp-mt__card' });
      const phoneDiscover = window.matchMedia('(max-width: 720px)').matches && !favPage && m.kind !== 'favourites';
      if (phoneDiscover) {
        const head = el('header', { class: 'wapp-disc__head' });
        const titles = el('div', { class: 'wapp-disc__titles' }, [
          el('h1', { class: 'wapp-disc__title', text: 'Discover' }),
          el('p', { class: 'wapp-disc__sub', text: 'Every token, on every network' }),
        ]);
        head.append(titles);
        card.append(head);
      }
      card.append(el('h2', { class: 'wapp__h2 sr-only', text: 'Marketplace' }));
      statsHost = el('div', { class: 'wapp-mt__stats' });
      renderStats();
      card.append(statsHost);
      startStats();
      const bar = el('div', { class: 'wapp-mt__bar' });
      // A swap can be started from here without picking a token first; the Swap page itself has no sidebar entry.
      const swapButton = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Buy / Sell', attrs: { type: 'button', 'data-markets-swap': '' } });
      swapButton.addEventListener('click', openSwapDialog);
      bar.append(swapButton);
      const kinds: [Kind, string, string][] = [['favourites', '★ Watchlist', 'Tokens you have starred'], ['liquidity', 'All', 'Every token Aretia knows on each network, the most recently traded first, then pools with no trade yet'], ['trending', 'Trending', 'Busiest right now'], ['rising', 'Rising', 'Tokens whose number of buyers is growing, top ten on every network'], ['top', 'Top', 'Most traded in 24 hours'], ['gainers', 'Gainers', 'Biggest price rises'], ['new', 'New', 'Tokens Aretia has just detected, with a trading pool']];
      const kindBox = el('div', { class: 'wapp__seg', attrs: { role: 'group', 'aria-label': 'List' } });
      for (const [k, label, tip] of kinds) {
        const kindChip = chip(label, m.kind === k, () => {
          // The ★ list has its own sidebar page, and the other lists live on Markets, so the title and the marked sidebar entry follow the choice.
          if (k === 'favourites' && !favPage && isMarketsHash(hashNow())) {
            location.hash = '#/favourites';
            return;
          }
          if (k !== 'favourites' && favPage) {
            favPage = false;
            location.hash = '#/swings';
          }
          m.kind = k;
          // New opens on the last 24 hours, so tokens detected days ago do not fill it; the other lists are not limited by age.
          if (k === 'new' && f.age === '0') {
            f.age = '24';
            autoAge = true;
          } else if (k !== 'new' && autoAge) {
            f.age = '0';
            autoAge = false;
          }
          tsort = startSort();
          pageNo = 1;
          rows = null;
          void load();
        }, tip);
        // Named so phones can show each list as an icon (see the max-width 720px rules in wallet/index.astro).
        kindChip.dataset.kind = k;
        kindBox.append(kindChip);
      }
      if (m.asset === 'tokens') bar.append(kindBox);
      if (m.asset === 'perps') {
        // Perps show in place, with their own filters (Volume, Gainers, Losers, Funding, Open interest) instead of the token lists.
        stopBoardWatch?.();
        stopBoardWatch = null;
        stopPricePoll?.();
        stopPricePoll = null;
        boardEl = null;
        tableEl = null;
        perpsEl ??= perpsBoard({ assets: assetSwitch('perps', setAsset) });
        // In the same list region as the tokens, so the bars hide on scroll exactly as they do for tokens (walletBarHide.ts).
        card.append(bar, el('div', { class: 'wapp-mt__main' }, [perpsEl]));
        if (enterAsset()) card.classList.add('is-asset-enter');
        target.append(card);
        target.style.minHeight = '';
        return;
      }
      if (m.asset === 'stocks') {
        const sb = el('div', { class: 'wapp__seg wapp-perps__filters', attrs: { role: 'group', 'aria-label': 'Stocks filter' } });
        for (const [k, label] of [['all', 'All'], ['gainers', 'Gainers'], ['losers', 'Losers']] as const) {
          sb.append(chip(label, stockFilter === k, () => {
            stockFilter = k;
            draw();
          }));
        }
        bar.append(sb);
      }
      // The 5M / 1H / 6H / 24H time window is not shown (owner, 2026-12-04): lists keep the window last chosen, 24 hours by default.
      if (false as boolean) {
        const win = el('div', { class: 'wapp__seg wapp-mt__win', attrs: { role: 'group', 'aria-label': 'Time window' } });
        for (const [w, label] of [['m5', '5M'], ['h1', '1H'], ['h6', '6H'], ['h24', '24H']] as [MarketWindow, string][]) {
          win.append(chip(label, m.window === w, () => {
            m.window = w;
            pageNo = 1;
            void load();
          }));
        }
        bar.append(win);
      }
      // The network is chosen from the rail beside the sidebar (the Aretia mark is every network), so there is no network menu here.
      if (m.kind === 'favourites') {
        bar.append(select('Price alerts', String(alerts.pct()), PCT_CHOICES.map((p): [string, string] => [String(p), `Alert at ±${p}%`]), (v) => {
          alerts.setPct(Number(v));
          draw();
        }));
      }
      const hide = el('input', { attrs: { type: 'checkbox', id: 'hide-risky-mk' } });
      hide.checked = f.hideRisky;
      hide.addEventListener('change', () => {
        f.hideRisky = hide.checked;
        refilter();
      });
      bar.append(el('label', { class: 'wapp-mt__check wapp__fine', attrs: { for: 'hide-risky-mk' } }, [hide, el('span', { text: 'Hide risky tokens' })]));
      if (m.kind !== 'favourites') {
        const bull = el('input', { attrs: { type: 'checkbox', id: 'bullish-mk' } });
        bull.checked = f.bullish;
        bull.addEventListener('change', () => {
          f.bullish = bull.checked;
          refilter();
        });
        bar.append(el('label', { class: 'wapp-mt__check wapp__fine', attrs: { for: 'bullish-mk', title: BULLISH_TEXT } }, [bull, el('span', { text: 'Bullish only' })]));
      }
      card.append(bar);
      const shownRows = visible();
      if (wideScreen() && m.asset === 'tokens' && m.kind !== 'favourites') {
        if (m.kind === 'liquidity' || moverRows.length === 0) moverRows = shownRows;
        extras ??= extrasStrip(userPick);
        extras.update(moverRows);
        bar.append(extras.element);
      }
      // The overview band sits above the list's own controls (mood, rising or falling, busiest venues from the market intelligence engine, and three short lists from the rows shown).
      // Only the all-networks view (the Aretia mark) has it; each single network keeps the plain table.
      if (m.chain === '' && rows !== null && !error && !gathering && m.kind !== 'favourites') {
        // The three cards draw what the market intelligence engine worked out from every eligible pool the index holds (not the list's own rows: Gainers holds
        // only risers, which would make the mood read 100 whatever the market did). Read once a minute; the band redraws when a newer answer arrives.
        const intel = intelNow(m.chain);
        const intelChain = m.chain;
        if (Date.now() - sampleTriedAt > 60_000 || (intel === null && Date.now() - sampleTriedAt > 15_000)) {
          sampleTriedAt = Date.now();
          const wanted = (): boolean => target.isConnected && !page && m.chain === intelChain && m.kind !== 'favourites';
          const wasLoading = intelLoading(intelChain);
          void fetchMarketIntel(intelChain, Date.now()).then((got) => {
            if (wanted() && (got ? got.asOf !== intel?.asOf : wasLoading)) draw();
            // An older copy was handed over at once: the new one, being worked out meanwhile, is read a little later.
            if ((got as { stale?: boolean } | null)?.stale)
              window.setTimeout(() => {
                if (wanted()) void fetchMarketIntel(intelChain, Date.now()).then((next) => void (next && next.asOf !== got?.asOf && wanted() && draw()));
              }, 16_000);
          });
        }
        const band = overviewBand(shownRows, { onOpen: userPick, intel, loading: intelLoading(m.chain) });
        if (band) card.insertBefore(band, bar);
      }
      if (rows !== null && lowHidden > 0 && m.kind !== 'favourites') {
        const limit = `$${Number(f.liquidity).toLocaleString('en-US')}`;
        const note = el('p', { class: 'wapp__fine wapp-mt__lownote', text: `${lowHidden} ${lowHidden === 1 ? 'token' : 'tokens'} with under ${limit} of liquidity (or none known) ${lowHidden === 1 ? 'is' : 'are'} hidden. ` });
        const show = el('button', { class: 'wapp__chip wapp__chip--btn', text: 'Show low-liquidity tokens', attrs: { type: 'button' } });
        show.addEventListener('click', () => {
          f.liquidity = '0';
          saveMinLiquidity(browserStorage(), '0');
          refilter();
        });
        note.append(show);
        card.append(note);
      }
      if (rows !== null && f.bullish && !ix && m.kind !== 'favourites') card.append(el('p', { class: 'wapp__fine', text: BULLISH_TEXT }));
      /** On a wide screen the list, its pager and its notes scroll inside this region while the side panel stays put. */
      let inMain: HTMLElement | null = null;
      if (staleAt !== null && rows !== null && !error) card.append(banner('info', `The market service is busy, so this is the list from ${ago(staleAt, Date.now())}. Aretia keeps trying and will refresh it by itself.`));
      // The kept list is shown as it is while the latest loads, without a note (the owner found it noise); the prices update in place.
      if (fromIndex && rows !== null && !error) card.append(banner('info', 'The outside market service is busy, so this list is read from Aretia’s own market index. It is shorter, and Aretia will switch back by itself.'));
      if (error) {
        card.append(banner('warn', error));
        const again = el('button', { class: 'wapp__chip wapp__chip--btn', text: 'Try again', attrs: { type: 'button' } });
        again.addEventListener('click', () => void load());
        card.append(again);
      }
      else if (rows === null || (gathering && previewAt === null)) {
        const words = gathering && gatherCount > 0 ? `Loading all tokens… ${gatherCount.toLocaleString('en-US')} so far` : 'Loading the list…';
        // Phones: placeholder rows in the shape of the list; wider screens keep the mark.
        card.append(window.matchMedia('(max-width: 720px)').matches ? listSkeleton(9, words) : loadingBlock(words, 72, true));
      }
      else if (m.kind === 'favourites' && favourites.list().length === 0) card.append(el('p', { class: 'wapp__fine', text: 'Your watchlist is empty. Tap the ☆ beside any token to keep it here.' }));
      else if (shownRows.length === 0 && (rows?.length ?? 0) > 0 && f.age !== '0' && !autoAge) {
        card.append(el('p', { class: 'wapp__fine', text: `None of the ${rows?.length ?? 0} tokens in this list were created in that time. Age here means how long ago the pool was created.` }));
        const any = el('button', { class: 'wapp__chip wapp__chip--btn', text: 'Show any age', attrs: { type: 'button' } });
        any.addEventListener('click', () => {
          f.age = '0';
          refilter();
        });
        card.append(any);
      } else if (shownRows.length === 0) card.append(el('p', { class: 'wapp__fine', text: f.bullish ? 'No token fits the bullish rule right now. Turn off Bullish only to see every token.' : f.hideRisky ? 'Nothing matches. Risky tokens are hidden: untick the box above to see them, or widen the filters.' : 'Nothing matches these filters right now.' }));
      else {
        // Aretia's own list holds everything it fetched and pages through it after sorting; the other lists ask for one page at a time.
        const shown = ix ? shownRows : m.kind !== 'favourites' ? (tsort.key ? sortRows(shownRows, tsort.key, tsort.dir) : shownRows).slice((pageNo - 1) * pageSize, pageNo * pageSize) : shownRows;
        // The page on screen is read for its liquidity lock first, so its Lock column fills in before the rest of a long list is looked at.
        locks.rate(shown);
        tableEl = marketTable({ rows: shown, rankStart: ix ? (ix.page - 1) * ix.size + 1 : m.kind !== 'favourites' ? (pageNo - 1) * pageSize + 1 : 1, sort: tsort, showRisk: false, selectedKey: panel.selectedKey(), ratingState: ratings.stateOf, favourites: { has: (r) => favourites.has(r.chain, r.address), toggle: toggleFavourite }, onSort: (key) => { tsort = tsort.key === key ? { key, dir: tsort.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' }; if (m.kind !== 'favourites') pageNo = 1; const server = ix ? serverSort(key, tsort.dir) : null; if (server) { ixSort = { kind: m.kind, ...server }; void load(true); } else draw(); }, onOpen: userPick, ...(m.chain === '' ? { showSpark: true, onTrade: (r: MarketRow) => (swapHandler(r) ?? (() => userPick(r)))() } : {}) });
        watchRows(shown);
        const featured = featuredForMarkets();
        // Phones show one board: every network together under the Aretia mark, or the one network picked in the network row.
        const phoneBoard = window.matchMedia('(max-width: 720px)').matches;
        // Favourites is a board too on a phone, under its own heading (a table on wider screens, as before).
        const boardMode = phoneBoard || (m.kind !== 'favourites' && m.chain === '');
        const body = boardMode
          ? marketBoard({ ...(phoneBoard ? { single: m.chain === '' ? ('all' as const) : m.chain, ...(m.kind === 'favourites' && m.asset === 'tokens' ? { singleTitle: 'Watchlist' } : { listLabel: m.asset === 'stocks' ? '' : (LIST_LABEL[m.kind] ?? '') }) } : {}), ...{}, onTrade: (r) => (swapHandler(r) ?? (() => userPick(r)))(), rows: shownRows, listKey: `${m.asset}:${m.kind}:${m.window}:${phoneBoard ? m.chain || 'all' : ''}`, isFill: (r) => boardFill.has(rowKey(r.chain, r.address)), fourth: fourthChain, onFourth: (c) => { fourthChain = c; draw(); }, onOpen: userPick, favourites: { has: (r) => favourites.has(r.chain, r.address), toggle: toggleFavourite } })
          : tableEl;
        stopBoardWatch?.();
        stopBoardWatch = null;
        stopCapWatch?.();
        stopCapWatch = null;
        stopPricePoll?.();
        stopPricePoll = null;
        if (boardMode) {
          // The live stream follows the pools whose cards are on screen in their columns, so a price moves as soon as the stream says it did.
          boardEl = body;
          liveRows = new Map(shownRows.filter((r) => r.source === 'index' && r.pool).map((r) => [poolKey(r), r]));
          stopBoardWatch = observeBoard(body, (keys) => live.setKeys(keys));
          // Once a second the cards on screen are also asked of DexScreener for a fresh price and price changes, so the board keeps moving whether or not
          // Aretia's own stream has seen a trade yet. A second is never started before the last one has come back.
          const rowsAt = new Map(shownRows.map((r) => [tableRowKey(r), r]));
          const vis = observeVisibleCards(body);
          let busy = false;
          const tick = setInterval(() => {
            if (busy || offscreen() || !body.isConnected) return;
            const want = vis.keys().map((k) => rowsAt.get(k)).filter((r): r is MarketRow => r !== undefined);
            if (want.length === 0) return;
            busy = true;
            void fetchLivePrices(want.map((r) => ({ chain: r.chain, address: r.address })))
              .then((got) => {
                const changed: MarketRow[] = [];
                const before = new Map<string, MarketRow>();
                for (const r of want) {
                  const v = got.get(tableRowKey(r));
                  if (!v) continue;
                  const moved = r.priceUsd !== v.priceUsd || Object.entries(v.change).some(([k, n]) => r.change[k as 'm5' | 'h1' | 'h6' | 'h24'] !== n);
                  if (!moved) continue;
                  before.set(tableRowKey(r), { ...r });
                  // The cap follows the price: the supply behind it has not changed in a second.
                  if (r.capUsd !== null && r.priceUsd !== null && r.priceUsd > 0) r.capUsd = r.capUsd * (v.priceUsd / r.priceUsd);
                  r.priceUsd = v.priceUsd;
                  r.change = { ...r.change, ...v.change };
                  changed.push(r);
                }
                if (changed.length > 0 && boardEl?.isConnected) updateBoardCards(boardEl, changed, before);
              })
              .finally(() => {
                busy = false;
              });
          }, 1000);
          stopPricePoll = () => {
            clearInterval(tick);
            vis.stop();
          };
          // A card with no market cap from the index asks DexScreener for it, for the cards on screen only, and shows it as soon as it arrives.
          const byKey = new Map(shownRows.map((r) => [tableRowKey(r), r]));
          stopCapWatch = observeMissingCaps(body, (keys) => {
            const want = keys.map((k) => byKey.get(k)).filter((r): r is MarketRow => r !== undefined && r.capUsd === null);
            if (want.length === 0) return;
            void fetchMissingCaps(want).then((got) => {
              const filled: MarketRow[] = [];
              for (const r of want) {
                const v = got.get(tableRowKey(r));
                if (!v) continue;
                r.capUsd = v.capUsd;
                r.capIsFdv = v.isFdv;
                filled.push(r);
              }
              if (filled.length > 0 && boardEl?.isConnected) updateBoardCards(boardEl, filled);
            });
          });
        } else {
          boardEl = null;
          // As on the board: once a second the rows inside the window are asked of DexScreener for a fresh price and price changes, so the
          // price (which flashes) and the change columns keep moving whether or not Aretia's own stream has seen a trade yet. A second request is
          // never started before the last one has come back. A price read from the chain in the last few seconds is kept.
          const rowsAt = new Map(shownRows.map((r) => [tableRowKey(r), r]));
          let busy = false;
          const tick = setInterval(() => {
            if (busy || offscreen() || !tableEl?.isConnected) return;
            const want = visibleRowKeys(tableEl).map((k) => rowsAt.get(k)).filter((r): r is MarketRow => r !== undefined);
            if (want.length === 0) return;
            busy = true;
            void fetchLivePrices(want.map((r) => ({ chain: r.chain, address: r.address })))
              .then((got) => {
                const changed: MarketRow[] = [];
                const before = new Map<string, MarketRow>();
                const now = Date.now();
                for (const r of want) {
                  const v = got.get(tableRowKey(r));
                  if (!v) continue;
                  const fromChain = r.pool ? chainLast.get(boardKey(r.chain, r.pool)) : undefined;
                  const price = fromChain && now - fromChain.at < 3_000 ? r.priceUsd : v.priceUsd;
                  const moved = r.priceUsd !== price || Object.entries(v.change).some(([k, n]) => r.change[k as 'm5' | 'h1' | 'h6' | 'h24'] !== n);
                  if (!moved) continue;
                  before.set(tableRowKey(r), { ...r, change: { ...r.change } });
                  if (price !== null && r.capUsd !== null && r.priceUsd !== null && r.priceUsd > 0) r.capUsd = r.capUsd * (price / r.priceUsd);
                  r.priceUsd = price;
                  r.change = { ...r.change, ...v.change };
                  changed.push(r);
                }
                if (changed.length > 0 && tableEl?.isConnected) updateLiveCells(tableEl, changed, before);
              })
              .finally(() => {
                busy = false;
              });
          }, 1000);
          stopPricePoll = () => clearInterval(tick);
        }
        const main = el('div', { class: 'wapp-mt__main' }, featured ? [featured, body] : [body]);
        if (phoneDiscover) {
          // New tokens as Aretia finds them, in one card where Top movers used to be: the island (walletIsland.ts) is moved in here
          // instead of floating above the list. The same element moves across redraws, so its place in the list of tokens is kept.
          const slot = el('div', { class: 'wapp-disc__island', attrs: { 'data-disc-island': '' } });
          const hold = (): void => void (islandTouched = true);
          const free = (): void => void setTimeout(() => (islandTouched = false), 350);
          slot.addEventListener('pointerdown', hold);
          slot.addEventListener('touchstart', hold, { passive: true });
          for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel'] as const) slot.addEventListener(ev, free, { passive: true });
          islandEl = document.querySelector<HTMLElement>('[data-wapp-island]') ?? islandEl;
          if (islandEl) slot.append(islandEl);
          else {
            // The island script may not have built it yet: move it in as soon as it appears.
            const watch = new MutationObserver(() => {
              const found = document.querySelector<HTMLElement>('[data-wapp-island]');
              if (!found) return;
              islandEl = found;
              if (slot.isConnected) slot.append(found);
              watch.disconnect();
            });
            watch.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => watch.disconnect(), 15_000);
          }
          // Order under the Discover title: network logos, then the new-tokens card, then the list icons and the list.
          // (The logos go back to their own place on every other page.)
          const discHead = card.querySelector<HTMLElement>(':scope > .wapp-disc__head');
          if (discHead) discHead.after(slot);
          else main.prepend(slot);
          const rail = railNode();
          if (rail) {
            railHome ??= { parent: rail.parentElement, next: rail.nextSibling };
            slot.before(rail);
          }
        } else restoreRail();
        if (enterAsset()) card.classList.add('is-asset-enter');
        inMain = main;
        card.append(main);
        const pages = m.kind === 'favourites' ? 1 : Math.max(1, Math.ceil(shownRows.length / pageSize));
        if (boardMode) tableEl = null;
        else main.append(ix ? indexPager(ix) : pager(pages));
        // Tokens with no picture get one looked up, then the table redraws once.
        const byChain = new Map<ChainId, string[]>();
        for (const r of shownRows) if (!r.icon && !cachedLogo(r.chain, r.address)) byChain.set(r.chain, [...(byChain.get(r.chain) ?? []), r.address]);
        if (byChain.size > 0) void Promise.all([...byChain].map(([c, a]) => ensureLogos(c, a))).then((r) => { if (r.some(Boolean)) draw(); });
      }
      if (m.kind === 'favourites') (inMain ?? card).append(favouriteAlerts());
      target.append(card);
      if (boardScroll && boardEl?.isConnected) {
        for (const col of boardEl.querySelectorAll<HTMLElement>('.wapp-bd__col')) {
          const list = col.querySelector<HTMLElement>('.wapp-bd__list');
          const y = boardScroll.get(col.dataset.chain ?? '');
          if (list && y) list.scrollTop = y;
        }
      }
      boardScroll = null;
      if (pageY > 0) {
        target.style.minHeight = '';
        if (Math.abs(window.scrollY - pageY) > 1) window.scrollTo(0, pageY);
      }
      // On a wide screen the panel opens on the selected row, or the first one when nothing is selected yet.
      if (tableEl && panelShown() && !page) {
        const shownNow = visible();
        const ordered = tsort.key ? sortRows(shownNow, tsort.key, tsort.dir) : shownNow;
        const cur = ordered.find((r) => tableRowKey(r) === panel.selectedKey()) ?? ordered[0];
        if (cur) {
          panel.show(cur);
          markSelected(tableEl, tableRowKey(cur));
        }
      }
    }

    // "Alerts on your phone" in a sheet, for Settings: on phones the Favourites list fills the screen, so the card under it cannot be reached.
    setAlertsOpener(() => openInsight({ label: 'Alerts on your phone', el: alertsCard({ account, session: sessionNow, signIn: signInNow, canSign: () => signerNow() !== null }) }));

    /** What the alerts do, and the recent ones, so a pop-up that has gone is never lost. */
    function favouriteAlerts(): HTMLElement {
      const box = el('div', { class: 'wapp-alerts' });
      box.append(alertsCard({ account, session: sessionNow, signIn: signInNow, canSign: () => signerNow() !== null }));
      const recent = el('section', { class: 'wapp-ra', attrs: { 'aria-labelledby': 'wapp-ra-title' } });
      const head = el('header', { class: 'wapp-ra__head' }, [el('h3', { class: 'wapp-ra__title', text: 'Recent alerts', attrs: { id: 'wapp-ra-title' } }), el('span', { class: 'wapp-ra__rule', text: `Moves of ±${alerts.pct()}% while this page is open` })]);
      recent.append(head);
      const log = alerts.log();
      if (log.length === 0) {
        recent.append(el('p', { class: 'wapp-ra__empty', text: 'No alerts yet. When a favourite moves, it shows here and pops up for a moment.' }));
      } else {
        const list = el('ul', { class: 'wapp-ra__list' });
        for (const a of log.slice(0, 8)) {
          const up = a.movePct > 0;
          const mark = el('span', { class: 'wapp-ra__mark', text: (a.symbol.trim()[0] ?? '?').toUpperCase(), attrs: { 'aria-hidden': 'true' } });
          if (a.icon) {
            const img = el('img', { attrs: { src: a.icon, alt: '', loading: 'lazy', width: '28', height: '28' } });
            img.addEventListener('error', () => img.remove());
            mark.append(img);
          }
          const row = el('button', { class: 'wapp-ra__row', attrs: { type: 'button', title: `Open ${a.symbol}: chart and details` } }, [
            mark,
            el('span', { class: 'wapp-ra__name' }, [el('strong', { text: a.symbol }), el('span', { class: 'wapp-ra__price', text: `now ${formatPrice(a.price)}` })]),
            el('span', { class: `wapp-ra__chg ${up ? 'is-up' : 'is-down'}`, text: `${up ? '▲ +' : '▼ '}${a.movePct.toFixed(1)}%` }),
            el('time', { class: 'wapp-ra__time', text: `${formatAge(Date.now() - a.at)} ago`, attrs: { datetime: new Date(a.at).toISOString() } }),
          ]);
          row.addEventListener('click', () => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: a.chain, address: a.address, symbol: a.symbol, name: a.symbol, icon: a.icon, page: 'swings' } })));
          list.append(el('li', {}, [row]));
        }
        recent.append(list);
      }
      box.append(recent);
      return box;
    }

    /** The pager for a page of Aretia's index: how many there are, page buttons, a jump box and the page size (kept in this browser). */
    function indexPager(info: IndexPage): HTMLElement {
      const go = (n: number): void => {
        pageNo = Math.min(Math.max(Math.floor(n) || 1, 1), info.pages);
        void load(true);
        target.scrollIntoView({ block: 'start' });
      };
      const button = (label: string, aria: string, to: number, disabled: boolean, current = false): HTMLButtonElement => {
        const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: label, attrs: { type: 'button', 'aria-label': aria, 'aria-pressed': String(current), ...(current ? { 'aria-current': 'page' } : {}) } });
        b.disabled = disabled;
        b.addEventListener('click', () => go(to));
        return b;
      };
      const nav = el('div', { class: 'wapp-mt__pager', attrs: { role: 'navigation', 'aria-label': 'Pages' } });
      nav.append(button('←', 'Previous page', info.page - 1, info.page <= 1));
      for (const n of pageButtons(info.page, info.pages)) nav.append(n === null ? el('span', { class: 'wapp__fine', text: '…' }) : button(String(n), `Page ${n}`, n, false, n === info.page));
      nav.append(button('→', 'Next page', info.page + 1, info.page >= info.pages));
      const jump = el('input', { class: 'wapp__input wapp-mt__pageno', attrs: { inputmode: 'numeric', 'aria-label': 'Go to page', placeholder: 'Page', value: '' } });
      jump.addEventListener('change', () => {
        if (jump.value.trim() !== '') go(Number(jump.value));
      });
      nav.append(jump);
      const size = el('select', { class: 'wapp__input', attrs: { 'aria-label': 'Rows per page' } });
      for (const n of PAGE_SIZE_CHOICES) size.append(el('option', { text: `${n} per page`, attrs: { value: String(n) } }));
      size.value = String(pageSize);
      size.addEventListener('change', () => {
        pageSize = Number(size.value);
        savePageSize(browserStorage(), pageSize);
        pageNo = 1;
        void load(true);
      });
      nav.append(size);
      return el('div', { class: 'wapp-mt__pagerbox' }, [el('p', { class: 'wapp__fine wapp-mt__showing', text: showingText(info.page, info.size, info.total, info.rows.length), attrs: { 'aria-live': 'polite' } }), nav]);
    }

    /** Previous and next arrows with a page number box. */
    function pager(pages: number): HTMLElement {
      const go = (n: number): void => {
        pageNo = Math.min(Math.max(n, 1), pages);
        draw();
        target.scrollIntoView({ block: 'start' });
      };
      const arrow = (label: string, aria: string, to: number, disabled: boolean): HTMLButtonElement => {
        const b = el('button', { class: 'wapp__chip wapp__chip--btn', text: label, attrs: { type: 'button', 'aria-label': aria } });
        b.disabled = disabled;
        b.addEventListener('click', () => go(to));
        return b;
      };
      const input = el('input', { class: 'wapp__input wapp-mt__pageno', attrs: { inputmode: 'numeric', 'aria-label': 'Page number', value: String(pageNo) } });
      input.value = String(pageNo);
      input.addEventListener('change', () => go(Number(input.value) || 1));
      return el('div', { class: 'wapp-mt__pager', attrs: { role: 'navigation', 'aria-label': 'Pages' } }, [
        arrow('←', 'Previous page', pageNo - 1, pageNo <= 1 || loading),
        el('span', { class: 'wapp__fine', text: 'Page' }),
        input,
        el('span', { class: 'wapp__fine', text: `of ${pages}` }),
        arrow('→', 'Next page', pageNo + 1, pageNo >= pages || loading),
      ]);
    }

    // The list refreshes by itself every half minute while it is on screen and no token page is open.
    setInterval(() => {
      if (!offscreen() && rows !== null && !loading) void load(true);
    }, 30_000);

    return {
      draw,
      /**
       * Opening Discover again (from Home or Search): the board is still in the page and up to date, so it is left as it is instead of
       * being built again (owner 2026-12-24: switching tabs must be smooth; rebuilding thousands of cards took most of a second on a phone).
       */
      drawIfChanged(): void {
        if (!page && boardEl?.isConnected && drawnFrom && drawnFrom.rows === rows && drawnFrom.key === drawKey()) return;
        draw();
      },
      ensureLoaded(): void {
        void quiet.then(() => {
          if (rows === null && !loading) void load();
        });
      },
      /** The sidebar's Favourites page shows this list as its favourites; leaving it puts the list back to what is trending. */
      /** Tokens · Stocks from the switch beside the network name, or asked for by the Perps page. */
      takeAsset(): void {
        const a = takeRequestedAsset();
        if (a && a !== m.asset) setAsset(a);
      },
      setFavouritesPage(on: boolean): void {
        if (on) {
          favPage = true;
          if (m.kind !== 'favourites') {
            m.kind = 'favourites';
            tsort = startSort();
            pageNo = 1;
            rows = null;
            void load();
          } else void load(true);
        } else if (favPage) {
          favPage = false;
          if (m.kind === 'favourites') {
            m.kind = 'gainers';
            tsort = startSort();
            pageNo = 1;
            rows = null;
            void load();
          }
        }
      },
      /** A token from a notification: its details and chart open in the panel, or as the token page on a narrow screen. */
      async showToken(t: { chain: ChainId; address: string; symbol: string; name: string; icon: string | null }, nameOf?: () => Promise<{ symbol: string; name: string; icon: string | null } | undefined>, clicked = false): Promise<void> {
        const reading = rowsFromFavourites([{ ...t, addedAt: Date.now() }]).catch(() => [] as MarketRow[]);
        const bare = (): MarketRow => ({ chain: t.chain, address: t.address, symbol: t.symbol, quoteSymbol: '', name: t.name, icon: t.icon, decimals: null, pool: '', priceUsd: null, capUsd: null, ageMs: null, txns24h: null, volume24hUsd: null, traders24h: null, change: { m5: null, h1: null, h6: null, h24: null }, liquidityUsd: null, risk: null, fresh: false });
        // Clicked on another page, which already named it: the page opens at once, and the figures the swap card's slippage needs follow.
        if (clicked && t.symbol) {
          // After onShow has finished choosing its tab: that takes the swap card back out of any token page.
          await Promise.resolve();
          const row = bare();
          if (isMarketsHash(hashNow())) window.history.replaceState(window.history.state, '', walletTokenPath(row.chain, row.address));
          pick(row);
          const full = (await reading)[0];
          if (!full) return;
          Object.assign(row, { liquidityUsd: full.liquidityUsd, ageMs: full.ageMs, change: full.change, decimals: full.decimals, priceUsd: full.priceUsd });
          retuneSlippage(row);
          return;
        }
        let got = await reading;
        // Opened from an address alone: the pool's row names the token; only when it cannot is the name looked up elsewhere.
        if (nameOf && !got[0]?.symbol) {
          const n = await nameOf().catch(() => undefined);
          const fallback = `${t.address.slice(0, 4)}…${t.address.slice(-4)}`;
          t = { ...t, symbol: n?.symbol || fallback, name: n?.name ?? '', icon: n?.icon ?? null };
          got = got.map((r) => ({ ...r, symbol: t.symbol, name: r.name || t.name, icon: r.icon ?? t.icon }));
        }
        // A token the market service has no pool for still opens, with what is known and dashes for the rest.
        const row: MarketRow = got[0] ?? bare();
        const [rated] = applyRatings([row], await fetchRatings([row]).catch(() => []));
        const shown = rateRows([rated ?? row])[0]!;
        if (!favPage && isMarketsHash(hashNow())) window.history.replaceState(window.history.state, '', walletTokenPath(shown.chain, shown.address));
        pick(shown);
      },
      /** A token whose row is already known (chosen in Launch Box): its page opens at once, with nothing to look up first. */
      showRow(r: MarketRow): void {
        openRow(r);
      },
      /** The network logo the user clicked becomes this list's network filter (they can still choose All networks). */
      setChain(id: ChainId | ''): void {
        if (m.chain === id) return;
        m.chain = id;
        pageNo = 1;
        const wasOpen = rows !== null || loading;
        // The network just chosen starts from nothing: the loading state, not the last network's tokens.
        rows = null;
        feedRows = null;
        indexRows = [];
        if (wasOpen) void load();
        else draw();
      },
      /** The network the lists are filtered to: a chain, or '' for every network. */
      chain: (): '' | ChainId => m.chain,
      /** Closes an open token page and shows the list (a network logo was clicked on it, owner 2026-12-18). */
      leavePage(): void {
        leave?.();
      },
      /** The exchange the lists are filtered to (a key of VENUES), or '' for every exchange. */
      venue: (): string => venuePick,
      setVenue(v: string): void {
        if (venuePick === v) return;
        venuePick = v;
        draw();
      },
    };
  }

  const markets = tokenBrowser(panel('markets'));

  // ------------------------------------------------------------------ Activity

  /**
   * A traded token as a button that opens its details and chart on Markets. When the swap was saved with the token's address that is
   * used; an older one is looked up by its symbol on the same network (the best-traded match), and if nothing matches, the symbol
   * is put in the search box.
   */
  function tokenLink(i: HistoryItem, symbol: string, address: string | undefined): HTMLElement {
    const b = el('button', { class: 'wapp-act__token', text: symbol, attrs: { type: 'button', title: `Open ${symbol}: chart and details` } });
    b.addEventListener('click', () => {
      const open = (hit: { address: string; name: string; icon: string | null; symbol: string }): void => {
        window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: i.chain, address: hit.address, symbol: hit.symbol, name: hit.name, icon: hit.icon, page: 'swings' } }));
      };
      if (address && address !== EVM_NATIVE_ADDRESS && address !== SOL_MINT) return open({ address, name: symbol, icon: null, symbol });
      b.disabled = true;
      void searchEverywhere(symbol, undefined, undefined, { accept: (h) => h.chain === i.chain && h.symbol.toUpperCase() === symbol.toUpperCase(), limit: 3 })
        .then((hits) => {
          const best = hits[0];
          if (best) return open(best);
          const box = document.querySelector<HTMLInputElement>('.wapp-search__input');
          if (box) {
            box.value = symbol;
            box.dispatchEvent(new Event('input', { bubbles: true }));
            box.focus();
          }
        })
        .catch(() => undefined)
        .finally(() => { b.disabled = false; });
    });
    return b;
  }

  function renderActivity(): void {
    activityPanel.replaceChildren();
    const card = activityPanel;
    card.append(el('h2', { class: 'wapp__h2', text: 'Made in Aretia' }));
    card.append(accountBar());
    card.append(el('p', { class: 'wapp__fine', text: 'Swaps and USDC moves made here, on every network. Kept on this device only.' }));
    void chainRuntime.orchestrator.active().then((moves) => {
      if (moves.length === 0) return;
      const box = el('div', { class: 'wapp__stack' }, [el('span', { class: 'wapp__eyebrow', text: 'USDC transfers in progress' })]);
      for (const m of moves) {
        const v = viewStatus(m, false);
        const go = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Open', attrs: { type: 'button' } });
        go.addEventListener('click', () => {
          location.hash = '#/send';
          showPayTab('transfer');
        });
        box.append(el('div', { class: 'wapp__provider' }, [el('div', {}, [el('strong', { text: `${CHAINS[m.quote.intent.sourceChain].name} to ${CHAINS[m.quote.intent.destinationChain].name}` }), el('span', { text: `${v.title}. ${v.detail}` })]), go]));
      }
      card.insertBefore(box, card.children[2] ?? null);
    });
    const items = [...history.list(host.getAddress()), ...history.list(evm.account)].sort((a, b) => b.at - a.at);
    if (items.length === 0) card.append(el('p', { class: 'wapp__fine', text: host.getAddress() || evm.account ? 'No swaps yet.' : 'Connect a wallet to see its swaps.' }));
    for (const i of items) {
      const row = el('div', { class: 'wapp__provider' });
      // Said as a buy or a sell with the price it was quoted at; a swap between two like assets keeps the plain wording.
      const s = summariseSwap(i.fromSymbol, i.toSymbol, Number(i.amountIn), Number(i.expectedOut));
      const sig3 = (n: number): string => n.toLocaleString('en-US', { maximumSignificantDigits: 3, maximumFractionDigits: 12 });
      if (s && s.kind !== 'swapped') {
        const price = s.priceUsd !== null ? `$${sig3(s.priceUsd)}` : `${sig3(s.priceInQuote ?? 0)} ${s.quote.symbol}`;
        const verb = s.kind === 'bought' ? 'Bought' : 'Sold';
        const money = s.kind === 'bought' ? `paid ${i.amountIn} ${i.fromSymbol}` : `expected ${i.expectedOut} ${i.toSymbol}`;
        // The token itself is a button: it opens that token's details and chart on Markets.
        const heading = el('strong', { text: `${verb} ${s.token.amount.toLocaleString('en-US', { maximumFractionDigits: 6 })} ` });
        heading.append(tokenLink(i, s.token.symbol, s.kind === 'bought' ? i.toAddress : i.fromAddress));
        row.append(el('div', {}, [heading, el('span', { text: `${price} each · ${money} · ${CHAINS[i.chain].name} · ${i.provider} · ${new Date(i.at).toLocaleString()}` })]));
      } else {
        const heading = el('strong', { text: `${i.amountIn} ${i.fromSymbol} → ` });
        heading.append(tokenLink(i, i.toSymbol, i.toAddress));
        row.append(el('div', {}, [heading, el('span', { text: `${CHAINS[i.chain].name} · ${i.provider} · ${new Date(i.at).toLocaleString()} · expected ${i.expectedOut} ${i.toSymbol}` })]));
      }
      const right = el('div', { class: 'wapp__row-actions' });
      right.append(el('span', { class: `wapp__state wapp__state--${i.status === 'confirmed' ? 'on' : i.status === 'failed' ? 'warn' : 'off'}`, text: i.status }));
      if (i.txId) right.append(el('a', { text: 'View', attrs: { href: EXPLORER_TX[i.chain] + encodeURIComponent(i.txId), target: '_blank', rel: 'noopener noreferrer' } }));
      if (i.txId && i.status === 'submitted') {
        const check = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Check status', attrs: { type: 'button' } });
        check.addEventListener('click', () => {
          const ex: SwapExecution = { id: i.id, quoteId: i.id, chain: i.chain, status: 'submitted', txId: i.txId!, startedAt: i.at, updatedAt: Date.now() };
          void getRouter().then((r) => r.trackExecution(ex, { timeoutMs: 4_000, intervalMs: 500 })).then((res) => {
            history.setStatus(i.id, res.status);
            pushTrades();
            renderActivity();
          });
        });
        right.append(check);
      }
      row.append(right);
      card.append(row);
    }

  }

  // ------------------------------------------------------------------ tabs

  const TAB_INTRO: Record<string, string> = {
    swap: '',
    markets: '',
  };
  const PAY_INTRO: Record<string, string> = {
    send: '',
    receive: '',
    ramp: 'Turn USDC into cash, or buy USDC with a bank card or transfer, through a licensed provider. Aretia never touches your money.',
    transfer: 'Send USDC from one network to another, or buy USDC with cash and have it end up where you want it. Your wallet approves each step.',
  };

  type TransferMode = 'move' | 'plan' | 'trade';
  let transferMode: TransferMode = 'move';
  function showTransferMode(mode: TransferMode): void {
    if (mode === 'trade' && !tradePanel) mode = 'move';
    transferMode = mode;
    document.querySelectorAll<HTMLElement>('[data-transfer-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.transferMode === mode)));
    document.querySelectorAll<HTMLElement>('[data-transfer-pane]').forEach((p) => (p.hidden = p.dataset.transferPane !== mode));
    void panels().then((p) => {
      if (transferMode !== mode) return;
      if (mode === 'move') p.crossChain.draw();
      else if (mode === 'trade') p.crossTrade?.draw();
      else p.planTab.draw();
    });
  }
  document.querySelectorAll<HTMLElement>('[data-transfer-mode]').forEach((b) => b.addEventListener('click', () => showTransferMode(b.dataset.transferMode === 'plan' ? 'plan' : b.dataset.transferMode === 'trade' ? 'trade' : 'move')));
  // The Move page hands a USDC move between networks to the Move USDC screen, filled in and priced (walletMove.ts).
  window.addEventListener('aretia:move-usdc', (e) => {
    const d = (e as CustomEvent<{ from: ChainId; to: ChainId; amount: string }>).detail;
    location.hash = '#/send';
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('[data-pay-tab="transfer"]')?.click();
      showTransferMode('move');
      void panels().then((p) => p.crossChain.prefill(d.from, d.to, d.amount));
    }, 60);
  });

  // Pay: Send, Receive, Cash out or top up, and Move USDC are one page with four cards.
  const receive = initReceive(document.querySelector<HTMLElement>('[data-pay-panel="receive"]') ?? el('div'), { solana: () => host.getAddress(), evm: () => evm.account });
  let payTab = 'send';
  function showPayTab(name: string): void {
    payTab = name;
    document.querySelectorAll<HTMLElement>('[data-pay-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.payTab === name)));
    document.querySelectorAll<HTMLElement>('[data-pay-panel]').forEach((p) => (p.hidden = p.dataset.payPanel !== name));
    const intro = document.querySelector<HTMLElement>('[data-pay-intro]');
    if (intro) intro.textContent = PAY_INTRO[name] ?? '';
    if (name === 'receive') receive.draw();
    if (name === 'ramp') void panels().then((p) => payTab === 'ramp' && p.ramp.draw());
    if (name === 'transfer') showTransferMode(transferMode);
  }
  document.querySelectorAll<HTMLElement>('[data-pay-tab]').forEach((b) => b.addEventListener('click', () => showPayTab(b.dataset.payTab ?? 'send')));

  // The two lists (Find Tokens, Marketplace) are tabs; Swap is its own page and shows the same swap panel.
  function showTab(name: string): void {
    releaseSwap();
    activeTab = name;
    // The Swap page's token page is opened again for whichever token the swap has, each time the tab is shown, and put away when it is left.
    stageKey = '';
    if (name !== 'swap' && stageEl) {
      stagePage?.close();
      stageEl.hidden = true;
    }
    const intro = root!.querySelector<HTMLElement>('[data-sw-intro]');
    if (intro) intro.textContent = TAB_INTRO[name] ?? '';
    document.querySelectorAll<HTMLElement>('[data-sw-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.swTab === name)));
    root!.querySelectorAll<HTMLElement>('[data-sw-panel]').forEach((p) => (p.hidden = p.dataset.swPanel !== name));
    if (name === 'markets') markets.ensureLoaded();
    if (name === 'swap') {
      render();
      void applyDefaultPair();
    }
  }
  document.querySelectorAll<HTMLElement>('[data-sw-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.swTab ?? 'new')));

  // ---- the swap, opened over the page it was started from (Marketplace, a token page) so nobody is sent away
  const swapDialog = document.querySelector<HTMLElement>('[data-swap-dialog]');
  const swapSlot = document.querySelector<HTMLElement>('[data-swap-dialog-slot]');
  const swapDialogOpen = (): boolean => !!swapDialog && !swapDialog.hidden;
  const swapHome = swapPanel.parentElement;
  const swapNext = swapPanel.nextSibling;
  let dialogReturnFocus: HTMLElement | null = null;
  const onDialogKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closeSwapDialog();
  };
  // ---- the swap, drawn beside a token's chart on its page (the right-hand side of a trading screen)
  let swapEmbedded = false;
  /** The page the swap card is placed in (a token page's side), so it can go back there after the swap pop-up closes. */
  let embedHost: HTMLElement | null = null;
  /** A page's card lent to the swap pop-up: returned to it when the pop-up closes. */
  let lentFrom: HTMLElement | null = null;
  function releaseSwap(): void {
    embedHost = null;
    if (!swapEmbedded) return;
    swapEmbedded = false;
    embedMint = '';
    embedToken = '';
    // The slippage worked out for that token does not follow the person to the next swap they open.
    s.marketSlippage = null;
    if (!s.slippageTouched) s.slippageBps = defaultSlippageBps(false);
    if (swapHome) swapHome.insertBefore(swapPanel, swapNext);
    swapPanel.hidden = true;
  }
  /** On the Swap page, opens the token page for the token the swap is about, with the swap card in its side panel. Does nothing off that page, or while the same token is already open. */
  function syncSwapStage(chain: ChainId, t: { address: string; symbol: string; name: string; icon: string | null }): void {
    if (activeTab !== 'swap' || swapDialogOpen()) return;
    const key = `${chain}:${t.address}`;
    if (key === stageKey) return;
    stageKey = key;
    if (!stageEl || !stagePage) {
      stagePage = createTokenPage();
      stageEl = el('div', { class: 'wapp__stack' }, [stagePage.element]);
      swapHome?.insertBefore(stageEl, swapPanel);
    }
    stageEl.hidden = false;
    void stagePage.open({
      chain,
      address: t.address,
      symbol: t.symbol,
      name: t.name,
      icon: t.icon,
      hideBack: true,
      onBack: () => undefined,
      onSwap: () => undefined,
      mountSwap: (host) => {
        swapEmbedded = true;
        embedHost = host;
        host.append(swapPanel);
        swapPanel.hidden = false;
        render();
      },
      unmountSwap: releaseSwap,
    });
  }
  const slippageFor = (r: MarketRow): ReturnType<typeof autoSlippage> => autoSlippage({ liquidityUsd: r.liquidityUsd, ageMs: r.ageMs, change5mPct: r.change.m5 ?? null, change1hPct: r.change.h1 ?? null });
  /** The token's figures arrived after its page opened: the suggested slippage follows them, unless the person chose one or moved on. */
  function retuneSlippage(r: MarketRow): void {
    // Only before a price has been asked for: a quote on screen, or a trade under way, keeps the slippage it was made with.
    if (!swapEmbedded || embedToken !== r.address || s.chain !== r.chain || s.phase !== 'idle') return;
    s.marketSlippage = slippageFor(r);
    if (!s.slippageTouched) s.slippageBps = s.marketSlippage.bps;
    render();
  }
  /** Puts the swap card into a token page. 'sell' has the token on the paying side instead (the token page's Sell button). */
  function embedSwap(host: HTMLElement, r: MarketRow, rec: { logo?: string | null; decimals?: number | null } | undefined, side: 'buy' | 'sell' = 'buy'): void {
    closeSwapDialog();
    swapEmbedded = true;
    embedAt = Date.now();
    embedMint = side === 'buy' ? r.address : '';
    embedToken = r.address;
    embedSide = side;
    embedHost = host;
    lentFrom = null;
    host.append(swapPanel);
    swapPanel.hidden = false;
    selectChain(r.chain);
    // The slippage this token needs, from its pool and how it is moving, unless the person has chosen one already.
    s.marketSlippage = slippageFor(r);
    // Market rows often carry no decimals; pick() reads them from the chain, so the placeholder is never used.
    const chosen = pick('to', { mint: r.address, symbol: r.symbol, name: r.name, decimals: r.decimals ?? rec?.decimals ?? 0, icon: r.icon ?? rec?.logo ?? null, verified: null }, r.chain);
    // Selling: once the token is chosen, the two sides are switched as the card's own switch button does.
    // The other side is the network's coin (or its first stablecoin when the token is the coin itself), never a token left over from
    // an earlier trade.
    // USDC pays on every network (owner 2026-12-18), unless the token is USDC itself (then the network's coin).
    const base = (): TokenInfo => {
      const { coin, stables } = essentialTokens(r.chain);
      const usdc = stables.find((t) => t.symbol.toUpperCase() === 'USDC') ?? stables[0];
      return usdc && usdc.mint.toLowerCase() !== r.address.toLowerCase() ? usdc : coin;
    };
    void chosen.then(() => {
      if (s.to?.mint !== r.address) return;
      const { coin, stables } = essentialTokens(r.chain);
      const basic = (t: TokenInfo | null): boolean => !!t && [coin, ...stables].some((e) => e.mint.toLowerCase() === t.mint.toLowerCase());
      if (side === 'sell') {
        // Selling: the token pays, the coin is received.
        s.from = s.to;
        s.to = base();
      } else if (!basic(s.from) || s.from?.mint.toLowerCase() === r.address.toLowerCase() || s.from?.mint.toLowerCase() !== base().mint.toLowerCase()) s.from = base();
      else return;
      s.picker = null;
      s.amount = '';
      resetQuote();
      render();
    });
    render();
  }
  function openSwapDialog(): void {
    if (!swapDialog || !swapSlot) return;
    if (embedHost?.isConnected) lentFrom = embedHost;
    releaseSwap();
    if (swapDialog.hidden) dialogReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    swapSlot.append(swapPanel);
    swapPanel.hidden = false;
    swapDialog.hidden = false;
    document.addEventListener('keydown', onDialogKey);
    render();
    swapDialog.querySelector<HTMLElement>('[data-swap-dialog-close]')?.focus();
  }
  function closeSwapDialog(): void {
    if (!swapDialog || swapDialog.hidden) return;
    swapDialog.hidden = true;
    document.removeEventListener('keydown', onDialogKey);
    if (swapHome) swapHome.insertBefore(swapPanel, swapNext);
    swapPanel.hidden = true;
    // The card came from a token page that is still open: it goes back there instead of disappearing from it.
    const back = lentFrom;
    lentFrom = null;
    if (back?.isConnected) {
      swapEmbedded = true;
      embedHost = back;
      back.append(swapPanel);
      swapPanel.hidden = false;
      render();
    }
    dialogReturnFocus?.focus?.();
    dialogReturnFocus = null;
    refreshDockedSwap?.();
  }
  swapDialog?.querySelector('[data-swap-dialog-close]')?.addEventListener('click', closeSwapDialog);
  swapDialog?.addEventListener('mousedown', (e) => {
    if (e.target === swapDialog) closeSwapDialog();
  });

  // ---- the top-bar search opens a token here, with its chart
  mountTokenSearch();

  // The tabs sit in the top bar beside the search box on a wide screen, and back above the page on a narrow one.
  const tabBar = root.querySelector<HTMLElement>('[data-sw-tabs]');
  const tabHome = tabBar?.parentElement ?? null;
  const tabNext = tabBar?.nextElementSibling ?? null;
  const placeTabs = (): void => {
    if (!tabBar || !tabHome) return;
    const bar = document.querySelector<HTMLElement>('header.nav .nav__bar');
    const search = document.querySelector<HTMLElement>('[data-wapp-search]');
    if (window.matchMedia('(min-width: 1081px)').matches && bar && search?.parentElement === bar) search.after(tabBar);
    else tabHome.insertBefore(tabBar, tabNext);
  };
  window.matchMedia('(min-width: 1081px)').addEventListener('change', placeTabs);
  placeTabs();
  // The island in the top bar: the newest tokens Aretia has detected, with a Buy button that opens the same swap as everywhere else.
  mountIsland({
    // Every network's newest pools, read from the live market lists (the server reads each once a minute and shares it), so the
    // pill is as fresh as the market is and covers every network, not only what Aretia's own registry has found so far.
    async load(): Promise<IslandToken[]> {
      await quiet;
      // Every network at once: asking one after another, with a pause between, left the pill empty for seconds.
      const all: IslandToken[] = [];
      let answered = 0;
      await Promise.all(
        CHAIN_IDS.map(async (chain) => {
          try {
            const res = await fetch(`/api/swings-market?kind=new&chain=${chain}&window=h24&page=1`);
            const body = (await res.json().catch(() => null)) as { rows?: MarketRow[] } | null;
            if (!res.ok || !body || !Array.isArray(body.rows)) return;
            answered++;
            for (const r of body.rows) all.push({ key: watchKey(r.chain, r.address), chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon, priceUsd: r.priceUsd, liquidityUsd: r.liquidityUsd, capUsd: r.capUsd, ageMs: r.ageMs, rating: r.risk?.label ?? null });
          } catch {
            // one network not answering leaves the others
          }
        }),
      );
      if (answered === 0) throw new Error('unavailable');
      return selectNewest(all);
    },
    buy: (t) => (isChainEnabled(t.chain) ? () => window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, icon: t.icon, decimals: null, liquidityUsd: t.liquidityUsd, priceUsd: t.priceUsd, fresh: true, risk: t.rating } satisfies SearchHit })) : null),
    view: (t) => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, icon: t.icon, page: 'swings' } })),
  });
  window.addEventListener(SHOW_MARKET_EVENT, (e) => {
    const t = (e as CustomEvent<{ chain: ChainId; address: string; symbol: string; name: string; icon: string | null; page?: 'swings' }>).detail;
    void (async () => {
      // From any other page it opens on Favourites, where price alerts come from (or Markets when asked); Markets and Favourites stay where they are.
      if (!isMarketsHash(hashNow()) && hashNow() !== '#/favourites') {
        location.hash = t.page === 'swings' ? '#/swings' : '#/favourites';
        await new Promise<void>((r) => window.addEventListener('hashchange', () => r(), { once: true }));
        await new Promise<void>((r) => setTimeout(r, 0));
      }
      await markets.showToken(t);
    })();
  });
  // "Buy" or "Sell" on a dashboard holding: the swap opens with that token to receive (Buy) or to pay with (Sell).
  window.addEventListener(SWAP_TOKEN_EVENT, (e) => {
    const t = (e as CustomEvent<SwapTokenRequest>).detail;
    void (async () => {
      if (tokenOpenMode(hashNow()) !== 'swap-page') {
        location.hash = '#/swap';
        await new Promise<void>((r) => window.addEventListener('hashchange', () => r(), { once: true }));
      }
      selectChain(t.chain);
      showTab('swap');
      const side = t.side === 'sell' ? 'from' : 'to';
      // Market rows often carry no decimals; pick() reads them from the chain, so the placeholder is never used.
      await pick(side, { mint: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals ?? 0, icon: t.icon, verified: null }, t.chain);
    })();
  });
  window.addEventListener(OPEN_TOKEN_EVENT, (e) => {
    const t = (e as CustomEvent<SearchHit>).detail;
    void (async () => {
      const mode = tokenOpenMode(hashNow());
      // From any other page (Social, Search, Launch) it opens the same Discover page, through its own address, so the chart is the same everywhere.
      if (mode === 'go-to-discover') {
        openedElsewhere = { key: `${t.chain}:${t.address}`.toLowerCase(), hit: t };
        marketLinkHandled = '';
        openTokenFrom(t.chain, t.address, hashNow());
        return;
      }
      // From Markets or Favourites a chosen token opens as the whole page, its chart with the swap beside it; on the Swap page the swap is already in place.
      if (mode === 'markets-dialog') {
        await markets.showToken({ chain: t.chain, address: t.address, symbol: t.symbol, name: t.name, icon: t.icon });
        return;
      }
      selectChain(t.chain);
      showTab('swap');
      // Market rows often carry no decimals; pick() reads them from the chain, so the placeholder is never used.
      await pick('to', { mint: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals ?? 0, icon: t.icon, verified: null }, t.chain);
    })();
  });

  // A saved WalletConnect session reconnects without a prompt; the library loads only if one exists.
  if (isProjectId(WC_PROJECT_ID) && hasSavedSession()) {
    void restoreWalletConnect(evm, WC_PROJECT_ID).then((account) => {
      if (account && evm.adapter) {
        linkEvm(evm.adapter);
        render();
      }
    });
  }

  showTab('markets');
  showPayTab('send');

  renderRail();
  void loadRuntime().then(() => {
    renderRail();
    render();
    markets.draw();
  });

  let linkHandled = '';
  let marketLinkHandled = '';
  /** What is known of the token just clicked on another page. Read once by openLinkedMarket. */
  let openedElsewhere: { key: string; hit: SearchHit } | null = null;
  /** Opens the swap for a token named only by chain and address: name and symbol from the search indexes, else from the chain. */
  async function openLinkedToken(chain: ChainId, address: string): Promise<void> {
    if (!runtime.loaded) await loadRuntime();
    const same = (a: string): boolean => (chain === 'solana' ? a === address : a.toLowerCase() === address);
    let hit: SearchHit | undefined = (await searchEverywhere(address, undefined, undefined, { accept: (h) => h.chain === chain && same(h.address), limit: 1 }).catch(() => []))[0];
    hit ??= (await lookupAddress(address)).find((h) => h.chain === chain);
    const fallback = `${address.slice(0, 4)}…${address.slice(-4)}`;
    const detail: SearchHit = hit ?? { chain, address, symbol: fallback, name: '', icon: null, decimals: null, liquidityUsd: null, priceUsd: null, fresh: false, risk: null };
    window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail }));
  }

  /** Opens Markets on a token named only in the link ("#/swings/<chain>/<address>"): name and symbol from the search indexes, else from the chain. */
  async function openLinkedMarket(chain: ChainId, address: string): Promise<void> {
    const launched = tokenOrigin(chain, address)?.startsWith('#/launchbox') ? keptLaunch(chain, address) : undefined;
    if (launched) {
      // After onShow has finished choosing its tab: that takes the swap card back out of any token page.
      await Promise.resolve();
      markets.showRow(launched);
      return releaseQuiet();
    }
    const known = openedElsewhere?.key === `${chain}:${address}`.toLowerCase() ? openedElsewhere.hit : null;
    openedElsewhere = null;
    if (!runtime.loaded) await loadRuntime();
    const same = (a: string): boolean => (chain === 'solana' ? a === address : a.toLowerCase() === address);
    // The pool's own row names the token; the wider search (Aretia's list, then the chain) runs only when it cannot.
    const nameOf = async (): Promise<SearchHit | undefined> => {
      const hit = (await searchEverywhere(address, undefined, undefined, { accept: (h) => h.chain === chain && same(h.address), limit: 1 }).catch(() => []))[0];
      return hit ?? (await lookupAddress(address)).find((h) => h.chain === chain);
    };
    await markets.showToken({ chain, address, symbol: known?.symbol ?? '', name: known?.name ?? '', icon: known?.icon ?? null }, known?.symbol ? undefined : nameOf, !!known).finally(() => releaseQuiet());
  }

  return {
    onShow(view) {
      closeSwapDialog();
      // "#/swings/<chain>/<address>" opens Markets with that token's chart and details beside the list.
      const marketLink = view === 'swings' ? parseMarketsHash(hashNow()) : null;
      if (!marketLink) {
        marketLinkHandled = '';
        // Discover asked for while a token page is open (the top bar's Discover): the list shows. Back returns to the token, because
        // the token's address is still the entry before this one.
        if (view === 'swings') {
          markets.leavePage();
          clearTokenOrigin();
        }
        document.documentElement.classList.remove('pre-token');
      }
      else if (marketLinkHandled !== `${marketLink.chain}:${marketLink.address}`) {
        marketLinkHandled = `${marketLink.chain}:${marketLink.address}`;
        void openLinkedMarket(marketLink.chain, marketLink.address);
      } else document.documentElement.classList.remove('pre-token'); // its page is still open
      // "#/swap/<chain>/<address>" (the Buy button on a public token page) opens the swap with that token to receive.
      const link = view === 'swap' ? parseSwapHash(hashNow()) : null;
      if (!link) linkHandled = '';
      else if (linkHandled !== `${link.chain}:${link.address}`) {
        linkHandled = `${link.chain}:${link.address}`;
        void openLinkedToken(link.chain, link.address);
      }
      railView = view === 'swap' ? 'swap' : 'markets';
      renderRail();
      showTab(view === 'swap' ? 'swap' : 'markets');
      render();
      if (view !== 'swap') markets.setFavouritesPage(view === 'favourites');
      if (view === 'swings') markets.takeAsset();
      markets.drawIfChanged();
      renderActivity();
    },
    onPayShow() {
      showPayTab(payTab);
    },
    onWalletChange() {
      evmResume.tried = false;
      autoSync();
      resetQuote();
      scheduleAuto();
      render();
      renderActivity();
    },
    onActivityShow() {
      renderActivity();
    },
    /** Discover's list is read in idle time before the tab is opened, so the tab opens full (owner 2026-12-25). */
    warmDiscover() {
      markets.ensureLoaded();
    },
    /** A wallet connected (or disconnected) from the Connect picker: the swap takes it up, or lets it go. */
    adoptEvm(name) {
      if (!name) {
        if (evm.account) void evm.disconnect().catch(() => undefined).finally(() => {
          announceEvm();
          render();
        });
        return;
      }
      evmResume.tried = false;
      const take = (account: string | null): void => {
        if (account && evm.adapter) {
          linkEvm(evm.adapter);
          announceEvm();
        }
        render();
      };
      if (/walletconnect|metamask/i.test(name) && isProjectId(WC_PROJECT_ID) && hasSavedSession()) void restoreWalletConnect(evm, WC_PROJECT_ID).then(take).catch(() => undefined);
      else void evm.resume(name).then(take).catch(() => undefined);
    },
    /** The connected Ethereum-style account, for Shield. */
    evmAccount: () => evm.account,
    /** Shield's "take it back": approve(spender, 0) on the token (or inside Permit2), signed by the connected Ethereum-style wallet. */
    async revokeEvm(chain, token, spender, via) {
      const adapter = evm.adapter;
      const info = CHAINS[chain];
      if (!adapter || !evm.account || info.evmChainId === null) throw new SwingsError('invalid', 'Connect your Ethereum-style wallet first (on the Swap page).');
      await adapter.switchChain(info.evmChainId);
      return adapter.sendTransaction({ from: evm.account, ...revokeTx(token, spender, via), value: '0x0', chainId: '0x' + info.evmChainId.toString(16) });
    },
  };
}

