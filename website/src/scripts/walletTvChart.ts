/**
 * Aretia's price chart: TradingView's licensed Advanced Charts library, drawn in the page from Aretia's own datafeed
 * (src/swings/charts/tvDatafeed.ts) instead of a third party's embedded page.
 *
 * The library files are not in the repository (they are licensed and fetched at build time, see
 * scripts/fetch-charting-library.ts) and are served from this site's own /charting_library/. When they are missing, or
 * fail to start, `onUnavailable` is called so the screen can show its fallback chart instead of an empty box.
 */
import { formatAxisPrice } from '../swings/market/types.js';
import type { ChainId } from '../swings/core/types.js';
import { holdLowPriority } from '../swings/charts/geckoGate.js';
import { createLiveStream } from './walletLiveStream.js';
import { currentTheme, type Theme } from './walletTheme.js';
import { createPoolDatafeed, SUPPORTED_RESOLUTIONS, type ChartStatus, type TvDatafeed } from '../swings/charts/tvDatafeed.js';
import { watchChainPrice } from '../swings/charts/chainWatch.js';

/** How long the chart waits after one read of the pool before the next (a read takes about 0.15 to 0.5 s, so a price arrives about every 0.7 s). */

const LIBRARY_PATH = '/charting_library/';
const LIBRARY_SCRIPT = `${LIBRARY_PATH}charting_library.standalone.js`;

interface TvWidget {
  remove(): void;
  onChartReady(cb: () => void): void;
  activeChart(): { onIntervalChanged(): { subscribe(ctx: null, cb: (interval: string) => void): void }; getPanes?(): { getMainSourcePriceScale?(): { setMode(mode: number): void; setAutoScale?(on: boolean): void } | null }[]; setVisibleRange?(range: { from: number; to: number }, options?: { percentRightMargin?: number }): Promise<void>; createStudy?(name: string, forceOverlay?: boolean, lock?: boolean): Promise<unknown> | unknown };
  headerReady(): Promise<void>;
  changeTheme?(theme: string): Promise<void>;
  applyOverrides?(overrides: Record<string, unknown>): void;
  createButton(options?: { align?: 'left' | 'right' }): HTMLElement;
  takeClientScreenshot?(): Promise<HTMLCanvasElement>;
}
interface TvGlobal {
  widget: new (options: Record<string, unknown>) => TvWidget;
}

export interface TvChartOptions {
  chain: ChainId;
  pool: string;
  /** The token being charted, such as "DOPE". The chart is named "DOPE / USD", or "DOPE / SOL" when prices are shown in the other token. */
  symbol: string;
  /** The other side of the pool, such as "SOL". When given, a "USD / SOL" switch appears in the chart's toolbar. */
  quoteSymbol?: string;
  /** Which token of the pool is priced: the first ("base", the default) or the second ("quote"). */
  token?: 'base' | 'quote';
  /** The address of the token that is priced, so a source that orders the pool's tokens the other way round is still charted right. */
  target?: string;
  /** A recent price in US dollars, used only to choose how many decimals the price scale shows. */
  priceHint?: number | null;
  exchange?: string | null;
  interval?: string;
  /** Show the drawing tools on the left. */
  toolbar?: boolean;
  /** Phones: no toolbars, legend or volume, and soft dotted grid lines; the page draws its own timeframe buttons. */
  minimal?: boolean;
  /** Shown in a sandboxed frame if the chart cannot be drawn (library not installed, blocked, or failed to start). */
  fallbackUrl?: string;
  /** The frame's accessible name. */
  title?: string;
  /** 'aretia': a market read by Aretia's own Market Indexer; candles come from its stored trades and no outside service is asked. */
  source?: 'aretia';
  /** With source 'aretia': false when the quote is not a dollar stablecoin, so prices can only be shown in the quote token. */
  usdAvailable?: boolean;
}

export interface TvChart {
  dispose(): void;
  /** Shows another timeframe ('1', '15', '60', '240' or '1D'). */
  setInterval?(interval: string): void;
  /** Horizontal lines across the chart at given prices (entry, liquidation, take profit, stop loss); replaces the last set. */
  setLines?(lines: readonly { price: number; text: string; color: string }[]): void;
}

/** What the clean phone chart leaves out, on top of what every chart leaves out. */
const MINIMAL_DISABLED = ['header_widget', 'left_toolbar', 'timeframes_toolbar', 'legend_widget', 'control_bar', 'create_volume_indicator_by_default', 'edit_buttons_in_legend', 'context_menus'];
/** The clean phone chart: dotted grid lines and no axis border. */
const minimalOverrides = (): Record<string, unknown> => ({
  'paneProperties.vertGridProperties.style': 1,
  'paneProperties.horzGridProperties.style': 1,
  'paneProperties.vertGridProperties.color': 'rgba(128, 128, 140, 0.18)',
  'paneProperties.horzGridProperties.color': 'rgba(128, 128, 140, 0.18)',
  'paneProperties.legendProperties.showLegend': false,
  'scalesProperties.lineColor': 'rgba(0, 0, 0, 0)',
});

let loading: Promise<TvGlobal> | null = null;

/** Loads the library once per page. Rejects when the files are not there. */
export function loadChartingLibrary(): Promise<TvGlobal> {
  const ready = (): TvGlobal | undefined => (window as unknown as { TradingView?: TvGlobal }).TradingView;
  const have = ready();
  if (have) return Promise.resolve(have);
  loading ??= new Promise<TvGlobal>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = LIBRARY_SCRIPT;
    script.async = true;
    script.onload = () => {
      const tv = ready();
      if (tv) resolve(tv);
      else reject(new Error('The chart library did not start.'));
    };
    script.onerror = () => reject(new Error('The chart library is not installed.'));
    document.head.append(script);
  }).catch((e: unknown) => {
    // Allow a later screen to try again (a failed load must not stick for the whole visit).
    loading = null;
    throw e;
  });
  return loading;
}

/**
 * Loads the chart library in the background, before any chart is opened, so the first chart does not wait for it. Safe to call
 * any number of times, and to ignore: if it fails, opening a chart tries again.
 */
export function preloadChartingLibrary(): void {
  const start = (): void => void loadChartingLibrary().catch(() => undefined);
  // After the page has settled, so it does not compete with what the reader is looking at.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 4_000 });
  else setTimeout(start, 1_500);
}

/** The backup chart's address in the page's mode: GeckoTerminal draws a light chart with light_chart=1 and a dark one with 0. Pure. */
export function themedFallback(url: string, theme: Theme): string {
  try {
    const u = new URL(url);
    u.searchParams.set('light_chart', theme === 'light' ? '1' : '0');
    return u.toString();
  } catch {
    return url;
  }
}

/** The chart's own colours for the page's light or dark mode: the library's theme plus the pane background, and the notes drawn over the chart. */
const PALETTE: Record<Theme, { bg: string; text: string; note: string; veil: string; link: string }> = {
  light: { bg: '#ffffff', text: '#111318', note: '#707582', veil: 'rgba(255,255,255,.96)', link: 'rgba(255,255,255,.8)' },
  dark: { bg: '#000000', text: '#ffffff', note: '#9a9aa0', veil: 'rgba(0,0,0,.96)', link: 'rgba(0,0,0,.8)' },
};
/** The chart's canvas in Aretia's colours (design system v1.0): the page's background, faint grid lines, readable scales. */
const paneOverrides = (t: Theme): Record<string, unknown> => ({
  'paneProperties.background': PALETTE[t].bg,
  'paneProperties.backgroundType': 'solid',
  'paneProperties.vertGridProperties.color': t === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(17,19,24,0.05)',
  'paneProperties.horzGridProperties.color': t === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(17,19,24,0.05)',
  'scalesProperties.textColor': PALETTE[t].note,
});

/** What is turned off: the datafeed carries one pool, so there is nothing to search or compare, and nothing is saved to a server. */
// 'use_localstorage_for_settings': the library must not keep its own copy of the chart's look. It did, and a light background or
// theme saved while the app was light came back over the dark theme the page asks for (a white chart in dark mode).
const DISABLED = ['create_volume_indicator_by_default', 'header_symbol_search', 'symbol_search_hot_key', 'header_compare', 'header_saveload', 'header_screenshot', 'display_market_status', 'popup_hints', 'use_localstorage_for_settings'];

/**
 * Room for the chart's own windows. The library draws Settings, Indicators and its other windows inside the chart's box, so on a chart
 * a few hundred pixels tall they were cut off, scrolled at once and lost their section names. While one is open the chart fills the
 * screen, and goes back when it closes. Watches the library's window layer in the chart's frame. Returns a stop function.
 */
export function roomForChartWindows(host: HTMLElement, frameDoc: Document): () => void {
  const isOpen = (): boolean => frameDoc.querySelector('#overlap-manager-root [data-dialog-name]') !== null;
  let open = false;
  // A chart already tall enough for the windows (the computer's Perps and token pages) keeps its size: the window opens over it.
  const TALL_ENOUGH = 560;
  const check = (): void => {
    const now = isOpen() && host.getBoundingClientRect().height < TALL_ENOUGH;
    if (now === open) return;
    open = now;
    host.classList.toggle('wapp-tv--window', now);
  };
  const watch = new MutationObserver(check);
  watch.observe(frameDoc.body, { childList: true, subtree: true });
  check();
  return () => {
    watch.disconnect();
    host.classList.remove('wapp-tv--window');
  };
}

/** The chart library's own saved look (its theme and chart colours), left from before it was told not to keep one. */
export const SAVED_CHART_LOOK = ['tradingview.current_theme.name', 'tradingview.chartproperties', 'tradingview.chartproperties.mainSeriesProperties'];

/** Clears the library's saved look, so the page's light or dark choice always decides the chart's colours. */
export function forgetSavedChartLook(storage: Pick<Storage, 'removeItem'> | null): void {
  for (const k of SAVED_CHART_LOOK) {
    try {
      storage?.removeItem(k);
    } catch {
      // blocked storage: nothing was saved there either
    }
  }
}
let lookForgotten = false;

/** Which unit prices are shown in: US dollars, or the other token of the pool. The choice lasts for the visit, so it carries from token to token. */
let lastCurrency: 'usd' | 'token' = 'usd';

/** How many times a chart that failed to load is started again, and how long it waits before the first (then twice, three times as long). */
const MAX_RESTARTS = 3;
const RESTART_AFTER_MS = 8_000;

/** The timeframe the reader last chose (1h, 4h...), so it survives opening another token or flipping the unit. */
let lastInterval: string | null = null;

/** Draws the chart into `host`. Returns a handle to take it down again. */
export function mountTvChart(
  host: HTMLElement,
  o: TvChartOptions,
  makeFeed: (currency: 'usd' | 'token', label: string, onLoadFailed: () => void, cancelled: () => boolean, onStatus?: (s: ChartStatus) => void) => TvDatafeed = (currency, label, onLoadFailed, cancelled, onStatus) =>
    createPoolDatafeed(
      { chain: o.chain, pool: o.pool, label, currency, ...(o.token ? { token: o.token } : {}), ...(o.target ? { target: o.target } : {}), ...(currency === 'usd' && o.priceHint !== undefined ? { priceHint: o.priceHint } : {}), ...(o.exchange !== undefined ? { exchange: o.exchange } : {}), ...(o.source ? { source: o.source } : {}) },
      {
        viaServer: '/api/swings-ohlcv',
        onLoadFailed,
        cancelled,
        ...(onStatus ? { onStatus } : {}),
        // A chart in a panel that is not showing (zero size) makes no live reads.
        visible: () => host.getClientRects().length > 0,
        // The last candle follows the pool's price from two live sources. First the pool itself, read from the chain through a public node every
        // fraction of a second (exact, and it does not wait for any service to catch up); it covers the main pool types on Solana and the
        // Ethereum-style networks. While it is delivering, it is the only source, so an older price from elsewhere never pulls the candle back.
        // Second, for any pool it cannot read, the index's live stream, which pushes the pool's new price as it is written (at most once a second).
        liveSource: (onPrice, side) => {
          const key = `${o.chain}:${o.chain === 'solana' ? o.pool : o.pool.toLowerCase()}`;
          let chainAt = 0;
          const stream = createLiveStream({
            url: String(import.meta.env.PUBLIC_MARKET_STREAM_URL ?? 'https://data.aretiafinance.org/stream'),
            onUpdates: (list) => {
              if (side !== 'base' || Date.now() - chainAt < 3_000) return;
              for (const u of list) if (u.key === key && typeof u.p_usd === 'number' && u.p_usd > 0) onPrice(u.p_usd);
            },
          });
          // Always name the pool to the data server, whatever side the price is in: the worker adds a watched pool the index does not know yet.
          stream.setKeys([key]);
          // The loop is shared with the token page's header, which asks for the same pool.
          const stopChain = o.target
            ? watchChainPrice({ chain: o.chain, pool: o.pool, target: o.target, visible: () => host.getClientRects().length > 0 }, (p) => {
                chainAt = Date.now();
                onPrice(p);
              })
            : (): void => undefined;
          return () => {
            stopChain();
            stream.stop();
          };
        },
      },
    ),
): TvChart {
  let widget: TvWidget | null = null;
  let disposed = false;
  /** True once this chart has been closed; reads still waiting their turn for GeckoTerminal are then dropped. */
  const isClosed = (): boolean => disposed;
  let library: TvGlobal | null = null;
  let restarts = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  // A market the page says has no dollar view is charted in its quote token only (no switch). The Markets page no longer says so for indexed pools: the index converts them to dollars.
  const tokenOnly = o.source === 'aretia' && o.usdAvailable === false && !!o.quoteSymbol;
  const canSwitch = !!o.quoteSymbol && !tokenOnly;
  let currency: 'usd' | 'token' = tokenOnly ? 'token' : canSwitch ? lastCurrency : 'usd';
  host.replaceChildren();
  host.classList.add('wapp-tv');
  // Every chart opens on 15m (owner 2026-12-18): a timeframe picked on an earlier chart is not carried over.
  lastInterval = null;
  // The chart asks for its candles in a moment, once the library has loaded; reads for the trades table wait for it.
  holdLowPriority(4_000);
  // Starting up the chart takes a second or so, and it only asks for candles afterwards. Reading them now overlaps the two,
  // so they are usually there the moment the chart asks. (A throwaway datafeed does the reading into a store they share.)
  try {
    makeFeed(currency, `${o.symbol} / ${currency === 'usd' ? 'USD' : o.quoteSymbol}`, () => undefined, isClosed).warm?.(lastInterval ?? o.interval ?? '15');
  } catch {
    // Not needed for the chart to work.
  }

  /** The backup chart (GeckoTerminal) shown when ours cannot be drawn, in the page's light or dark mode. */
  let fallbackFrame: HTMLIFrameElement | null = null;
  const unavailable = (): void => {
    if (disposed || !o.fallbackUrl) return;
    host.classList.remove('wapp-tv');
    const frame = document.createElement('iframe');
    frame.title = o.title ?? 'Price chart';
    frame.src = themedFallback(o.fallbackUrl, currentTheme());
    fallbackFrame = frame;
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups');
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
    host.replaceChildren(frame);
  };

  /** 1m 5m 15m 1h 4h D as buttons in the chart's top bar, the one in use highlighted (the library's own favourites setting showed none). */
  function addTimeframes(w: TvWidget): void {
    const frames: [string, string][] = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1h'], ['240', '4h'], ['1D', 'D']];
    void w.headerReady().then(() => {
      if (disposed || widget !== w) return;
      const chart = w.activeChart() as unknown as { setResolution(r: string): void; resolution?(): string };
      const buttons: [string, HTMLElement][] = [];
      const paint = (now: string): void => {
        for (const [r, b] of buttons) {
          const on = r === now || (r === '1D' && (now === 'D' || now === '1D'));
          b.style.background = on ? 'rgba(127,127,127,0.22)' : 'transparent';
          b.style.fontWeight = on ? '700' : '500';
          b.setAttribute('aria-pressed', String(on));
        }
      };
      for (const [r, label] of frames) {
        if (!SUPPORTED_RESOLUTIONS.includes(r)) continue;
        const b = w.createButton({ align: 'left' });
        b.textContent = label;
        b.title = `${label} candles`;
        b.style.cssText = 'cursor:pointer;padding:2px 7px;border-radius:6px;white-space:nowrap';
        b.addEventListener('click', () => {
          lastInterval = r;
          chart.setResolution(r);
          paint(r);
        });
        buttons.push([r, b]);
      }
      paint(chart.resolution?.() ?? lastInterval ?? o.interval ?? '15');
      w.activeChart().onIntervalChanged().subscribe(null, (iv) => paint(iv));
    }).catch(() => undefined);
  }

  /** "Alert" in the chart's toolbar: opens Aretia's price alerts (walletAlerts.ts). */
  function addAlert(w: TvWidget): void {
    void w.headerReady().then(() => {
      if (disposed || widget !== w) return;
      const button = w.createButton();
      button.title = 'Set a price alert';
      button.setAttribute('aria-label', 'Set a price alert');
      button.style.cssText = 'display:inline-flex;align-items:center;gap:6px;white-space:nowrap;cursor:pointer;padding:0 4px';
      button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/></svg><span>Alert</span>';
      button.addEventListener('click', () => { void import('./walletAlerts').then((a) => a.openAlerts()); });
    }).catch(() => undefined);
  }

  /** A share button in the chart's toolbar: the chart as a picture framed with Aretia Finance's name and link, to share, copy or save. */
  function addShare(w: TvWidget): void {
    if (!w.takeClientScreenshot) return;
    void w.headerReady().then(() => {
      if (disposed || widget !== w) return;
      const button = w.createButton();
      button.title = 'Share this chart as a picture';
      button.setAttribute('aria-label', 'Share this chart as a picture');
      // Icon and word on one line (the toolbar would otherwise stack them).
      button.style.cssText = 'display:inline-flex;align-items:center;gap:6px;white-space:nowrap;cursor:pointer;padding:0 4px';
      button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg><span>Share</span>';
      button.addEventListener('click', () => {
        const label = `${o.symbol} / ${currency === 'usd' ? 'USD' : o.quoteSymbol ?? ''}`;
        void import('./walletShareCard').then(({ openShareSheet, drawChartCard, changeDirection }) =>
          openShareSheet({ title: 'Share this chart', name: o.symbol, text: `${o.symbol} on Aretia Finance`, alt: `${label} chart`, render: async () => {
            // The price and 24-hour change from the page's own header (in dollars), when it shows them.
            const price = document.querySelector<HTMLElement>('[data-live="price"]')?.textContent?.trim() || null;
            const change = document.querySelector<HTMLElement>('[data-live="chg24"]')?.textContent?.trim() || null;
            return drawChartCard(await w.takeClientScreenshot!(), label, price ? { price, change, up: changeDirection(change) } : null);
          } }),
        );
      });
    }).catch(() => undefined);
  }

  /** The "USD / SOL" switch in the chart's own toolbar, with the unit in use highlighted. Flipping it redraws the chart in the other unit. */
  function addSwitch(w: TvWidget, TradingView: TvGlobal): void {
    void w.headerReady().then(() => {
      if (disposed || widget !== w) return;
      const button = w.createButton();
      const doc = button.ownerDocument;
      const part = (text: string, active: boolean): HTMLElement => {
        const s = doc.createElement('span');
        s.textContent = text;
        s.style.cssText = active ? 'color:#2563eb;font-weight:700' : 'color:#787b86';
        return s;
      };
      const slash = part(' / ', false);
      button.replaceChildren(part('USD', currency === 'usd'), slash, part(o.quoteSymbol!, currency === 'token'));
      button.title = currency === 'usd' ? `Show prices in ${o.quoteSymbol}` : 'Show prices in US dollars';
      button.addEventListener('click', () => {
        if (disposed) return;
        currency = currency === 'usd' ? 'token' : 'usd';
        lastCurrency = currency;
        try {
          w.remove();
        } catch {
          // Already gone.
        }
        host.replaceChildren();
        build(TradingView);
      });
    }).catch(() => undefined);
  }

  /**
   * A chart whose first load of candles failed stays empty on its own. So it is started again after a pause, a few times,
   * which is usually enough for a busy data source to have recovered, instead of waiting for the reader to reload the page.
   */
  function scheduleRestart(): void {
    if (disposed || restartTimer !== null || restarts >= MAX_RESTARTS || !library) return;
    const lib = library;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (disposed) return;
      restarts++;
      try {
        widget?.remove();
      } catch {
        // Already gone.
      }
      host.replaceChildren();
      build(lib);
    }, RESTART_AFTER_MS * (restarts + 1));
  }

  /** The chart's own area says where its candles came from, or why there are none, instead of a blank chart with red warning icons. */
  let overlay: HTMLElement | null = null;
  let chartReady = false;
  let wide = false;
  let zoomOffered = false;
  let currentFeed: TvDatafeed | null = null;
  function applyAxis(w: TvWidget): void {
    if (!chartReady) return;
    offerZoom(w);
    fitFew(w);
    if (!wide) return;
    try {
      // A price that moved a thousandfold (a pool that rugged, or just launched) is unreadable on a straight axis: use the logarithmic one (mode 1).
      w.activeChart().getPanes?.()[0]?.getMainSourcePriceScale?.()?.setMode(1);
    } catch {
      // The library version has no such call: the straight axis stays.
    }
  }
  /**
   * A pool whose price jumped or fell by more than tenfold has a history that dwarfs today's candles. A "Recent" button in the chart's
   * toolbar zooms to the run of prices around today's, and "All" brings the whole history back.
   */
  /**
   * A quiet token has few candles, which the chart draws at its usual width at the right-hand edge, so most of its history looks
   * missing (owner 2026-12-22). Fewer than this many: every candle is fitted across the chart's width, once per chart.
   */
  const FIT_BELOW = 200;
  const MIN_FIT = 20;
  const NORMAL_BARS = 120;
  let fitted = false;
  function fitFew(w: TvWidget): void {
    const o = currentFeed?.opened?.();
    // Only a history with enough candles to read as a chart; one or two candles keep their normal width (never one huge block).
    if (fitted || !o || o.count >= FIT_BELOW || o.count < MIN_FIT || !o.step) return;
    fitted = true;
    const chart = w.activeChart();
    const to = Math.floor(Date.now() / 1000);
    // At least NORMAL_BARS candle widths in view, so candles are never drawn wider than a normal chart's.
    const from = Math.min(Math.floor(o.first / 1000), to - Math.floor((o.step / 1000) * NORMAL_BARS));
    void chart.setVisibleRange?.({ from: from - Math.max(60, (to - from) * 0.02), to }, { percentRightMargin: 5 })?.catch(() => undefined);
  }
  function offerZoom(w: TvWidget): void {
    if (zoomOffered || !chartReady || !currentFeed?.zoomRange?.()) return;
    zoomOffered = true;
    void w
      .headerReady()
      .then(() => {
        if (disposed || widget !== w) return;
        const button = w.createButton();
        let recent = false;
        const paint = (): void => {
          button.textContent = recent ? 'All' : 'Recent';
          button.title = recent ? 'Show the whole price history' : "Zoom to the recent prices: the history is far from today's price";
        };
        paint();
        button.addEventListener('click', () => {
          const range = currentFeed?.zoomRange?.();
          const chart = w.activeChart();
          if (!range || !chart.setVisibleRange) return;
          const to = Math.floor(Date.now() / 1000);
          // A little room before the first recent candle, but never so much that the candle ahead of it (at the old price) comes into view.
          const room = Math.max(300, (to - range.recent / 1000) * 0.08);
          const from = recent ? range.all / 1000 : Math.max(range.recent / 1000 - room, range.before / 1000 + 1);
          recent = !recent;
          paint();
          void chart
            .setVisibleRange({ from: Math.floor(from), to }, { percentRightMargin: 5 })
            .then(() => {
              // The price axis is fitted to the candles now in view, not to the ones that were.
              try {
                chart.getPanes?.()[0]?.getMainSourcePriceScale?.()?.setAutoScale?.(true);
              } catch {
                // The library version has no such call.
              }
            })
            .catch(() => undefined);
        });
      })
      .catch(() => undefined);
  }
  /**
   * The page's market can be one Aretia's index has no trades for (AAVE on Polygon pointed at an empty AAVE/WETH pool, owner 2026-12-22),
   * while the token trades in another market the index follows. Before any "no candles" message, the token's market with the newest
   * trade is found and charted instead, once.
   */
  let triedOther = false;
  async function otherMarket(): Promise<string | null> {
    if (!o.target) return null;
    try {
      const r = await fetch(`/api/v1/tokens/${encodeURIComponent(o.chain)}/${encodeURIComponent(o.target)}`, { headers: { accept: 'application/json' } });
      if (!r.ok) return null;
      const j = (await r.json()) as { data?: { markets?: { address?: string; lastTradeAt?: string | null }[] } };
      const here = o.pool.toLowerCase();
      const best = (j.data?.markets ?? [])
        .filter((m) => m.address && m.lastTradeAt && m.address.toLowerCase() !== here)
        .sort((a, b) => Date.parse(b.lastTradeAt!) - Date.parse(a.lastTradeAt!))[0];
      return best?.address ?? null;
    } catch {
      return null;
    }
  }
  function showStatus(w: TvWidget | null, s: ChartStatus): void {
    if (disposed) return;
    if (s.kind !== 'ok' && !triedOther && o.target && library) {
      triedOther = true;
      const lib = library;
      void otherMarket().then((pool) => {
        if (!pool || disposed) return showStatus(w, s);
        o.pool = pool;
        restarts = 0;
        try {
          widget?.remove();
        } catch {
          // Already gone.
        }
        host.replaceChildren();
        build(lib);
      });
      return;
    }
    overlay?.remove();
    overlay = null;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const el = host.ownerDocument.createElement('div');
    el.className = 'wapp-tv-status';
    el.setAttribute('role', 'status');
    if (s.kind === 'ok') {
      // How far the prices moved decides the axis and the Recent button, whether or not there is a note to show.
      wide = !!s.wideRange;
      if (w) applyAxis(w);
      // The data source is not named; only what a reader needs to judge the candles: they are old, or built from trades.
      const label = s.badge ?? (s.source === 'geckoterminal-stale' ? 'Prices a little old' : s.source === 'trades' ? 'Built from the latest trades' : '');
      if (!label) return;
      el.textContent = label;
      if (s.note) el.title = s.note;
      el.style.cssText = 'position:absolute;right:76px;bottom:46px;z-index:5;pointer-events:auto;font:11px/1.3 var(--font-body,system-ui),sans-serif;color:var(--tvc-note);background:var(--tvc-veil);padding:2px 6px;border-radius:6px;cursor:help;max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    } else {
      const retryable = s.kind === 'failed' && restarts < MAX_RESTARTS && !!library;
      el.style.cssText = 'position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;font:14px/1.45 var(--font-body,system-ui),sans-serif;color:var(--tvc-text);background:var(--tvc-veil)';
      // Solid, so the library's own faint "No data here" does not show through the message.
      el.style.background = PALETTE[currentTheme()].bg;
      if (s.kind === 'empty') {
        const title = host.ownerDocument.createElement('strong');
        title.textContent = 'No trades yet';
        title.style.fontSize = '16px';
        el.append(title);
      }
      const text = host.ownerDocument.createElement('div');
      text.style.maxWidth = '420px';
      text.textContent = s.kind === 'empty' ? (s.message ?? 'There is no chart to draw until this market trades.') : retryable ? 'Loading the chart…' : 'No trades recorded for this market yet. The price above is live.';
      el.append(text);
      if (!retryable) {
        const b = host.ownerDocument.createElement('button');
        b.type = 'button';
        b.textContent = 'Try again';
        b.style.cssText = 'font:600 13px var(--font-body,system-ui),sans-serif;padding:7px 14px;border-radius:8px;border:1px solid #2563eb;background:#2563eb;color:#fff;cursor:pointer';
        b.addEventListener('click', () => {
          if (disposed || !library) return;
          restarts = 0;
          try {
            widget?.remove();
          } catch {
            // Already gone.
          }
          host.replaceChildren();
          build(library);
        });
        el.append(b);
      }
    }
    host.append(el);
    overlay = el;
  }

  /** The colours of the notes drawn over the chart, for the page's current mode. */
  function paintPalette(): void {
    const p = PALETTE[currentTheme()];
    host.style.setProperty('--tvc-text', p.text);
    host.style.setProperty('--tvc-note', p.note);
    host.style.setProperty('--tvc-veil', p.veil);
    host.style.setProperty('--tvc-link', p.link);
  }
  /** When the reader switches light / dark, the chart follows without being rebuilt (its drawings stay). */
  let shownTheme: Theme = currentTheme();
  let stopRoom: (() => void) | null = null;
  const themeWatch = new MutationObserver(() => {
    const t = currentTheme();
    if (t === shownTheme) return;
    shownTheme = t;
    paintPalette();
    if (overlay?.style.inset) overlay.style.background = PALETTE[t].bg;
    if (fallbackFrame && o.fallbackUrl) fallbackFrame.src = themedFallback(o.fallbackUrl, t);
    const w = widget;
    if (!w || !chartReady) return;
    const paint = (): void => {
      try {
        w.applyOverrides?.(paneOverrides(t));
      } catch {
        // The library version has no such call.
      }
    };
    if (w.changeTheme) void w.changeTheme(t).then(paint, paint);
    else paint();
  });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function build(TradingView: TvGlobal): void {
    library = TradingView;
    paintPalette();
    chartReady = false;
    wide = false;
    zoomOffered = false;
    fitted = false;
    overlay = null;
    const feed = makeFeed(currency, `${o.symbol} / ${currency === 'usd' ? 'USD' : o.quoteSymbol}`, scheduleRestart, isClosed, (s) => showStatus(widget, s));
    if (!lookForgotten) {
      lookForgotten = true;
      try {
        forgetSavedChartLook(window.localStorage);
      } catch {
        // no storage: nothing to clear
      }
    }
    // TradingView asks for a text link to tradingview.com outside the chart canvas: one caption just under each chart.
    if (host.parentElement && !host.parentElement.querySelector(':scope > .tv-credit')) {
      const credit = document.createElement('p');
      credit.className = 'tv-credit';
      credit.innerHTML = 'Charts powered by <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView</a>';
      host.after(credit);
    }
    try {
        const w = new TradingView.widget({
          container: host,
          library_path: LIBRARY_PATH,
          datafeed: feed,
          symbol: `${o.chain}:${o.pool}`,
          interval: lastInterval ?? o.interval ?? '15',
          locale: 'en',
          timezone: 'Etc/UTC',
          theme: currentTheme(),
          autosize: true,
          loading_screen: { backgroundColor: PALETTE[currentTheme()].bg, foregroundColor: '#3b82f6' },
          // Geist, as in the rest of the app (the library falls back to its own font where it cannot use it).
          custom_font_family: "'Inter Variable', 'Inter', -apple-system, system-ui, sans-serif",
          // Prices on the axis and in the legend: a tiny one is 0.0₅3264, not 3.264e-6.
          custom_formatters: { priceFormatterFactory: (info: { format?: string } | null) => (info?.format === 'price' || !info ? { format: (price: number) => formatAxisPrice(price) } : null) },
          // Quick timeframe buttons and the candle-style picker in the top bar, as on TradingView (owner 2026-12-13).
          favorites: { chartTypes: ['Candles', 'Line', 'Area'] },
          // The chart's frame comes from this site's own page, not a blob: one, so the page's script lock (scripts/pageCsp.mjs) does not stop it.
          enabled_features: ['iframe_loading_same_origin'],
          disabled_features: [...DISABLED, ...(o.toolbar ? [] : ['left_toolbar']), ...(o.minimal ? MINIMAL_DISABLED : [])],
          overrides: { ...paneOverrides(currentTheme()), ...(o.minimal ? minimalOverrides() : {}), 'mainSeriesProperties.candleStyle.upColor': '#16c784', 'mainSeriesProperties.candleStyle.downColor': '#ea3943', 'mainSeriesProperties.candleStyle.borderUpColor': '#16c784', 'mainSeriesProperties.candleStyle.borderDownColor': '#ea3943', 'mainSeriesProperties.candleStyle.wickUpColor': '#16c784', 'mainSeriesProperties.candleStyle.wickDownColor': '#ea3943' },
        });
        widget = w;
        currentFeed = feed;
        // The credit TradingView's licence asks for is the library's own logo in the chart, which links to tradingview.com (owner, 2026-12-03: no text label).
        // Remember the timeframe the reader picks, but only one the datafeed can serve.
        w.onChartReady(() => {
          chartReady = true;
          applyAxis(w);
          addShare(w);
          if (!o.minimal) addTimeframes(w);
          if (!o.minimal) addAlert(w);
          // Stochastic RSI in the pane under the price, in place of volume (owner, 2026-12-09). The phone's clean chart has neither.
          if (!o.minimal) {
            try {
              const chart = w.activeChart();
              void Promise.resolve(chart.createStudy?.('Stochastic RSI', false, false))
                .then(() => {
                  // A short pane (owner 2026-12-12): the price keeps most of the height.
                  const panes = (chart as unknown as { getPanes?: () => { setHeight?: (h: number) => void }[] }).getPanes?.() ?? [];
                  const h = Math.max(48, Math.min(80, Math.round(host.clientHeight * 0.12)));
                  for (const pane of panes.slice(1)) pane.setHeight?.(h);
                })
                .catch(() => undefined);
            } catch {
              // The library has no such study.
            }
          }
          try {
            const frameDoc = host.querySelector('iframe')?.contentDocument;
            stopRoom?.();
            if (frameDoc?.body) stopRoom = roomForChartWindows(host, frameDoc);
          } catch {
            // The frame is not readable: its windows stay in the chart's box.
          }
          try {
            w.activeChart().onIntervalChanged().subscribe(null, (interval) => {
              fitted = false;
              if (SUPPORTED_RESOLUTIONS.includes(interval)) lastInterval = interval;
            });
          } catch {
            // The chart is already gone.
          }
        });
        // The USD / token switch lives in the chart's top toolbar, which the clean phone chart leaves out.
        if (canSwitch && !o.minimal) addSwitch(w, TradingView);
    } catch {
      unavailable();
    }
  }

  loadChartingLibrary()
    .then((TradingView) => {
      if (!disposed) build(TradingView);
    })
    .catch(unavailable);

  let wantLines: readonly { price: number; text: string; color: string }[] = [];
  let lineIds: unknown[] = [];
  // Entry line (owner 2026-12-19, as in Perps): the average price this wallet paid for the token, with its gain or loss since,
  // from the Trades figures walletApp publishes on window.AretiaEntries. Prices in US dollars only.
  const entryKey = o.target ? (/^0x[0-9a-fA-F]{40}$/.test(o.target) ? `${o.chain}:${o.target.toLowerCase()}` : o.target) : null;
  const entryLine = (): { price: number; text: string; color: string }[] => {
    if (!entryKey || currency !== 'usd') return [];
    const e = (window as unknown as { AretiaEntries?: Map<string, { entry: number; pct: number | null }> }).AretiaEntries?.get(entryKey);
    if (!e || !(e.entry > 0)) return [];
    const pct = e.pct;
    const text = pct === null || !Number.isFinite(pct) ? 'Entry' : `Entry ${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(2)}%`;
    return [{ price: e.entry, text, color: pct !== null && pct < 0 ? '#ef4444' : '#22c55e' }];
  };
  const onEntries = (): void => {
    if (!disposed) drawLines();
  };
  window.addEventListener('aretia:entries', onEntries);
  const drawLines = (): void => {
    if (!chartReady || !widget) return;
    type C = { createShape?(p: { time?: number; price: number }, o: Record<string, unknown>): unknown; removeEntity?(id: unknown): void };
    let c: C;
    try {
      c = (widget as unknown as { activeChart(): C }).activeChart();
    } catch {
      return;
    }
    for (const id of lineIds) {
      try {
        c.removeEntity?.(id);
      } catch {
        // already gone
      }
    }
    lineIds = [];
    const now = Math.floor(Date.now() / 1000);
    for (const l of [...wantLines, ...entryLine()]) {
      try {
        const made = c.createShape?.({ time: now, price: l.price }, { shape: 'horizontal_line', lock: true, disableSelection: true, disableSave: true, disableUndo: true, zOrder: 'top', overrides: { linecolor: l.color, linewidth: 1, linestyle: 2, showLabel: true, text: l.text, textcolor: l.color, fontsize: 11, horzLabelsAlign: 'left', vertLabelsAlign: 'bottom', showPrice: true } });
        void Promise.resolve(made).then((id) => {
          if (id !== undefined && id !== null) lineIds.push(id);
        });
      } catch {
        // this library build cannot draw shapes
      }
    }
  };
  const readyWatch = setInterval(() => {
    if (chartReady) {
      clearInterval(readyWatch);
      drawLines();
    }
  }, 500);

  return {
    setLines(lines) {
      const key = (ls: readonly { price: number; text: string }[]): string => ls.map((l) => `${l.text}@${l.price}`).join('|');
      if (key(lines) === key(wantLines) && lineIds.length === lines.length + entryLine().length) return;
      wantLines = lines;
      drawLines();
    },
    setInterval(interval: string) {
      if (!SUPPORTED_RESOLUTIONS.includes(interval)) return;
      lastInterval = interval;
      try {
        if (chartReady) (widget as unknown as { activeChart(): { setResolution(r: string): void } } | null)?.activeChart().setResolution(interval);
      } catch {
        // The chart is gone or not ready: the next one opens on this timeframe.
      }
    },
    dispose() {
      disposed = true;
      window.removeEventListener('aretia:entries', onEntries);
      clearInterval(readyWatch);
      themeWatch.disconnect();
      stopRoom?.();
      if (restartTimer !== null) clearTimeout(restartTimer);
      restartTimer = null;
      try {
        widget?.remove();
      } catch {
        // The library may already have torn itself down with the page.
      }
      widget = null;
      host.replaceChildren();
    },
  };
}
