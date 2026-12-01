/**
 * Perps (phase 1, read only): Hyperliquid's perpetual markets in Aretia's own screens. A list of every market (price, 24h change, funding,
 * volume, open interest, maximum leverage) kept live from Hyperliquid's WebSocket, and a market page with the chart, the numbers and the
 * order book. Nothing here signs or sends: trading arrives in a later phase behind its own switch. Drawn with DOM calls only.
 */
import { compactUsd, formatPrice } from '../swings/market/types.js';
import { createHlClient, createHlStream, fundingView, sortMarkets, type HlClient, type HlStream, type MarketSort, type PerpBook, type PerpMarket } from '../swings/perps/hyperliquid.js';
import { createPerpDatafeed } from '../swings/perps/datafeed.js';
import { listSkeleton } from '../lib/loader';
import { accountView, positionRow } from './walletPerpsAccount';
import { perpsTestnet, tradingMode } from './walletPerpsFlag';
import { evmProvider } from './walletEvmEvent';
import { createHlAccountClient } from '../swings/perps/hyperliquid.js';
import { coinPic } from './walletPerpsPic';
import { assetSwitch } from './walletMarketKinds';
import { addHold, openQuickLook, PEEK_ICONS, type QuickLookItem } from './walletPeek';

export { PERPS_LAB_KEY, perpsListed } from './walletPerpsFlag';

/** Where the address bar points inside Perps: the list, or one market ("#/perps/BTC"). Pure. */
export function perpsRoute(hash: string): { coin: string | null } {
  const m = /^#\/perps(?:\/([A-Za-z0-9:_-]{1,32}))?\/?$/.exec(hash);
  return { coin: m?.[1] ?? null };
}

const SORTS: [MarketSort, string][] = [
  ['volume', 'Volume'],
  ['gainers', 'Gainers'],
  ['losers', 'Losers'],
  ['funding', 'Funding'],
  ['oi', 'Open interest'],
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const pct = (n: number | null, digits = 2): string => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`);


export interface PerpsPage {
  show(hash: string): void;
  hide(): void;
}

/** The numbers a market's quick look shows, as label and value, leaving out the ones not known. Pure. */
export function perpPeekStats(m: PerpMarket): [string, string][] {
  const out: [string, string][] = [];
  const f = fundingView(m.fundingHourly);
  if (f) out.push(['Funding 1h', `${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%`], ['Funding yearly', `${f.yearlyPct >= 0 ? '+' : ''}${f.yearlyPct.toFixed(1)}%`]);
  if (m.openInterestUsd !== null) out.push(['Open interest', compactUsd(m.openInterestUsd)]);
  if (m.volume24hUsd !== null) out.push(['Volume 24h', compactUsd(m.volume24hUsd)]);
  out.push(['Max leverage', `${m.maxLeverage}x${m.onlyIsolated ? ' isolated' : ''}`]);
  if (m.oraclePx !== null) out.push(['Oracle', formatPrice(m.oraclePx)]);
  return out.slice(0, 6);
}

export function initPerps(root: HTMLElement, o: { client?: HlClient; stream?: HlStream; evmAccount?: () => string | null } = {}): PerpsPage {
  // Phase 3: with the Labs test-network switch on, the whole page reads Hyperliquid's test network, so a market's number in an order is
  // the test network's own.
  const testnet = perpsTestnet();
  const client = o.client ?? createHlClient({ testnet });
  const stream = o.stream ?? createHlStream({ testnet });
  let markets: PerpMarket[] | null = null;
  let failed = false;
  let sort: MarketSort = 'volume';
  /** Long or short chosen from a market's quick look: the order ticket opens as soon as that market's page is drawn. */
  let pendingSide: boolean | null = null;
  let query = '';
  let visible = false;
  let refreshTimer: ReturnType<typeof setInterval> | undefined;
  let stopMids: (() => void) | null = null;
  let detail: { coin: string; dispose(): void } | null = null;
  const priceCells = new Map<string, HTMLElement>();
  // Phase 2: the person's own account (read only), shown above the markets and, for one market, on its page.
  const acct = accountView({
    evmAccount: o.evmAccount ?? (() => null),
    openMarket: (coin) => (location.hash = `#/perps/${encodeURIComponent(coin)}`),
    client: createHlAccountClient({ testnet }),
    testnet,
    cancel: (coin, oid) => {
      const a = o.evmAccount?.() ?? null;
      const mode = tradingMode(a);
      const provider = evmProvider();
      const asset = markets?.find((x) => x.coin === coin)?.asset;
      if (mode === 'off' || !a || !provider || asset === undefined) return null;
      return import('./walletPerpsTrade').then((t) => t.cancelOrder({ asset, oid, mode, account: a, provider }));
    },
  });

  const load = async (): Promise<void> => {
    try {
      const rows = await client.markets();
      if (rows.length === 0) throw new Error('empty');
      markets = rows;
      failed = false;
    } catch {
      failed = markets === null;
    }
    if (visible && !detail) drawList();
  };

  const listView = el('div', 'wpp');
  const detailView = el('div', 'wpp-detail');
  root.replaceChildren(listView, detailView);

  function drawList(): void {
    priceCells.clear();
    listView.replaceChildren();
    const head = el('header', 'wpp__head');
    const titles = el('div', 'wpp__titles');
    titles.append(el('h2', 'wpp__title', 'Perpetual Market'), el('p', 'wpp__sub', testnet ? 'Hyperliquid test network: play money, for trying trading out.' : 'Long or short with leverage, on Hyperliquid. Prices in US dollars.'));
    head.append(titles, el('span', 'wpp__badge', testnet ? 'Testnet' : 'Preview'));
    // Tokens · Perps · Stocks, as on Markets: Tokens and Stocks go back to Markets with that list.
    listView.append(assetSwitch('perps'), head, acct.el);

    const search = el('input', 'wapp__input wpp__search');
    search.type = 'search';
    search.placeholder = 'Search markets';
    search.value = query;
    search.setAttribute('aria-label', 'Search markets');
    search.addEventListener('input', () => {
      query = search.value.trim().toUpperCase();
      drawRows(list);
    });
    const chips = el('div', 'wpp__chips');
    chips.setAttribute('role', 'tablist');
    for (const [id, label] of SORTS) {
      const b = el('button', 'wpp__chip', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(sort === id));
      b.addEventListener('click', () => {
        sort = id;
        chips.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        drawRows(list);
      });
      chips.append(b);
    }
    listView.append(search, chips);
    const list = el('div', 'wpp__list');
    listView.append(list);
    drawRows(list);
  }

  function drawRows(list: HTMLElement): void {
    priceCells.clear();
    list.replaceChildren();
    if (markets === null) {
      list.append(failed ? el('p', 'wpp__empty', 'Hyperliquid did not answer. Trying again in a few seconds.') : listSkeleton(10, 'Loading markets'));
      return;
    }
    const rows = sortMarkets(markets, sort).filter((m) => !query || m.coin.toUpperCase().includes(query));
    if (rows.length === 0) {
      list.append(el('p', 'wpp__empty', 'No market matches.'));
      return;
    }
    for (const m of rows) {
      const row = el('button', 'wpp-row');
      row.type = 'button';
      row.setAttribute('aria-label', `${m.coin}, ${formatPrice(m.markPx)}, ${pct(m.change24h)} today`);
      const text = el('span', 'wpp-row__text');
      const line = el('span', 'wpp-row__line');
      line.append(el('strong', '', m.coin), el('span', 'wpp-row__lev', `${m.maxLeverage}x`));
      const f = fundingView(m.fundingHourly);
      text.append(line, el('small', 'wpp-row__sub', `Vol ${compactUsd(m.volume24hUsd)} · OI ${compactUsd(m.openInterestUsd)}${f ? ` · Fund ${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : ''}`));
      const side = el('span', 'wpp-row__side');
      const price = el('strong', 'wpp-row__price', formatPrice(m.midPx ?? m.markPx));
      priceCells.set(m.coin, price);
      const chg = el('span', `wpp-row__chg${m.change24h === null ? '' : m.change24h >= 0 ? ' is-up' : ' is-down'}`, pct(m.change24h));
      side.append(price, chg);
      row.append(coinPic(m.coin, 44), text, side);
      row.addEventListener('click', () => {
        location.hash = `#/perps/${encodeURIComponent(m.coin)}`;
      });
      // Press and hold: a quick look at the market over the list, with Long and Short where trading is open (walletPeek.ts).
      addHold(row, () => peekMarket(m, row));
      list.append(row);
    }
  }

  function peekMarket(m: PerpMarket, from: HTMLElement): void {
    const card = el('div', 'wapp-peek__card');
    const head = el('div', 'wapp-peek__head');
    const pic = coinPic(m.coin, 44);
    pic.classList.add('wapp-peek__logo');
    const who = el('div', 'wapp-peek__who');
    who.append(el('strong', '', `${m.coin} perp`), el('span', '', `Hyperliquid${testnet ? ' test network' : ''} · up to ${m.maxLeverage}x`));
    head.append(pic, who);
    const priceRow = el('div', 'wapp-peek__price');
    priceRow.append(el('strong', '', formatPrice(m.midPx ?? m.markPx)));
    if (m.change24h !== null) priceRow.append(el('span', `wapp-peek__chg ${m.change24h >= 0 ? 'is-up' : 'is-down'}`, pct(m.change24h)));
    const stats = el('dl', 'wapp-peek__stats');
    for (const [k, v] of perpPeekStats(m)) {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      stats.append(d);
    }
    card.append(head, priceRow, stats);
    const p = acct.positionFor(m.coin);
    if (p) {
      const mine = el('p', `wpp-peek__pos ${p.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}`);
      mine.textContent = `Your ${p.side}: ${Math.abs(p.size)} ${m.coin} at ${p.leverage.value}x · ${p.unrealizedPnl >= 0 ? '+' : '−'}$${Math.abs(p.unrealizedPnl).toFixed(2)}`;
      card.append(mine);
    }
    const go = (side: boolean | null): void => {
      pendingSide = side;
      location.hash = `#/perps/${encodeURIComponent(m.coin)}`;
    };
    const items: QuickLookItem[] = [{ text: 'Open chart', glyph: PEEK_ICONS.chart, run: () => go(null) }];
    if (tradingMode(o.evmAccount?.() ?? null) !== 'off') {
      items.push({ text: `Long ${m.coin}`, glyph: 'M6 15l6-6 6 6', run: () => go(true), cls: 'is-long' }, { text: `Short ${m.coin}`, glyph: 'M6 9l6 6 6-6', run: () => go(false), cls: 'is-short' });
    }
    openQuickLook({ label: `${m.coin} perp at a glance`, card, items }, from);
  }

  function openDetail(coin: string): void {
    if (detail?.coin === coin) return;
    detail?.dispose();
    const m = markets?.find((x) => x.coin === coin) ?? null;
    detailView.replaceChildren();
    const ctl = new AbortController();
    const stops: (() => void)[] = [];
    let chart: { dispose(): void; setInterval?(i: string): void } | null = null;
    detail = {
      coin,
      dispose: () => {
        ctl.abort();
        stops.forEach((s) => s());
        chart?.dispose();
        detail = null;
      },
    };

    const top = el('div', 'wpp-detail__top');
    const back = el('button', 'wpp-detail__back');
    back.type = 'button';
    back.setAttribute('aria-label', 'Back to the markets');
    back.textContent = '‹';
    back.addEventListener('click', () => {
      location.hash = '#/perps';
    });
    const who = el('div', 'wpp-detail__who');
    const line = el('div', 'wpp-row__line');
    line.append(el('strong', '', `${coin}-USD`), el('span', 'wpp-row__lev', m ? `${m.maxLeverage}x` : ''));
    who.append(line, el('small', 'wpp-row__sub', 'Perpetual on Hyperliquid'));
    top.append(back, coinPic(coin, 40), who);
    const head = el('div', 'wpp-detail__price');
    const big = el('strong', '', m ? formatPrice(m.midPx ?? m.markPx) : '–');
    const chg = el('span', `wpp-row__chg${m?.change24h == null ? '' : m.change24h >= 0 ? ' is-up' : ' is-down'}`, pct(m?.change24h ?? null));
    head.append(big, chg);
    stops.push(
      stream.onMids((mids) => {
        const p = mids[coin];
        if (p !== undefined) big.textContent = formatPrice(p);
      }),
    );

    const chartHost = el('div', 'wpp-detail__chart');
    const tfs = el('div', 'wpp-detail__tfs');
    for (const [iv, label] of [['1', '1m'], ['15', '15m'], ['60', '1H'], ['240', '4H'], ['1D', '1D']] as const) {
      const b = el('button', 'wpp-detail__tf', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(iv === '15'));
      b.addEventListener('click', () => {
        tfs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        chart?.setInterval?.(iv);
      });
      tfs.append(b);
    }
    void import('./walletTvChart').then(({ mountTvChart }) => {
      if (ctl.signal.aborted) return;
      chart = mountTvChart(
        chartHost,
        { chain: 'ethereum', pool: `hyperliquid-${coin}`, symbol: `${coin}-USD`, interval: '15', minimal: true, priceHint: m?.markPx ?? null, title: `${coin} perpetual chart` },
        (_currency, label) => createPerpDatafeed({ coin, label, markPx: m?.markPx ?? 1, client, stream }),
      );
    });

    const stats = el('dl', 'wpp-detail__stats');
    const stat = (k: string, v: string): void => {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      stats.append(d);
    };
    if (m) {
      const f = fundingView(m.fundingHourly);
      stat('Mark price', formatPrice(m.markPx));
      stat('Oracle price', formatPrice(m.oraclePx));
      stat('24h volume', compactUsd(m.volume24hUsd));
      stat('Open interest', compactUsd(m.openInterestUsd));
      stat('Funding / hour', f ? `${f.hourlyPct >= 0 ? '+' : ''}${f.hourlyPct.toFixed(4)}%` : '–');
      stat('Funding / year', f ? pct(f.yearlyPct, 1) : '–');
      stat('Max leverage', `${m.maxLeverage}x${m.onlyIsolated ? ' (isolated only)' : ''}`);
    }

    const bookBox = el('section', 'wpp-book');
    bookBox.append(el('h3', 'wpp-book__title', 'Order book'));
    const bookBody = el('div', 'wpp-book__body');
    bookBox.append(bookBody);
    const drawBook = (b: PerpBook): void => {
      const asks = b.asks.slice(0, 8).reverse();
      const bids = b.bids.slice(0, 8);
      const max = Math.max(...asks.map((l) => l.sz * l.px), ...bids.map((l) => l.sz * l.px), 1);
      bookBody.replaceChildren();
      const row = (l: { px: number; sz: number }, side: 'ask' | 'bid'): HTMLElement => {
        const r = el('div', `wpp-book__row is-${side}`);
        r.style.setProperty('--depth', `${Math.round(((l.sz * l.px) / max) * 100)}%`);
        r.append(el('span', 'wpp-book__px', formatPrice(l.px)), el('span', 'wpp-book__sz', l.sz.toLocaleString('en-US', { maximumFractionDigits: 4 })), el('span', 'wpp-book__usd', compactUsd(l.sz * l.px)));
        return r;
      };
      asks.forEach((l) => bookBody.append(row(l, 'ask')));
      const bestAsk = b.asks[0]?.px;
      const bestBid = b.bids[0]?.px;
      const spread = bestAsk && bestBid ? ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 100 : null;
      bookBody.append(el('div', 'wpp-book__spread', spread === null ? 'Spread –' : `Spread ${spread.toFixed(3)}%`));
      bids.forEach((l) => bookBody.append(row(l, 'bid')));
    };
    bookBody.append(listSkeleton(6, 'Loading the order book'));
    void client.book(coin, ctl.signal).then((b) => b && drawBook(b), () => undefined);
    let lastBook = 0;
    stops.push(
      stream.onBook(coin, (b) => {
        // At most four redraws a second: the book changes many times a second and the eye cannot follow more.
        const now = Date.now();
        if (now - lastBook < 250) return;
        lastBook = now;
        drawBook(b);
      }),
    );

    const trade = el('div', 'wpp-detail__trade');
    const long = el('button', 'wpp-detail__long', 'Long');
    const short = el('button', 'wpp-detail__short', 'Short');
    long.type = 'button';
    short.type = 'button';
    // Phase 3/4: the buttons open the order ticket where trading is allowed (tradingMode) and a wallet is connected; otherwise they say why not.
    const note = el('p', 'wpp-detail__note');
    const account = (): string | null => o.evmAccount?.() ?? null;
    const mode = tradingMode(account());
    if (mode === 'off') {
      long.disabled = true;
      short.disabled = true;
      note.textContent = 'Trading opens soon. These are live Hyperliquid prices; nothing here places an order yet.';
    } else {
      note.textContent = mode === 'testnet' ? 'Test network: play money.' : 'Orders go to Hyperliquid from your own wallet. Aretia never holds your funds.';
      const openSide = (isLong: boolean): void => {
        const a = account();
        const provider = evmProvider();
        if (!a || !provider || !m) {
          note.textContent = 'Connect an Ethereum-style wallet first (MetaMask, Rabby or WalletConnect, from Swap on an Ethereum network). Its address is your Hyperliquid account.';
          return;
        }
        void import('./walletPerpsTrade').then((t) =>
          t.openTicket({ market: m, mid: () => markNow ?? m.markPx, long: isLong, mode, account: a, provider, available: acct.available(), onDone: () => acct.refresh() }),
        );
      };
      long.addEventListener('click', () => openSide(true));
      short.addEventListener('click', () => openSide(false));
      if (pendingSide !== null) openSide(pendingSide);
    }
    pendingSide = null;
    trade.append(long, short, note);

    // The person's own position in this market, kept live.
    const mine = el('section', 'wpp-mine');
    let markNow: number | null = m?.midPx ?? m?.markPx ?? null;
    const drawMine = (): void => {
      const p = acct.positionFor(coin);
      mine.replaceChildren();
      mine.hidden = !p;
      if (!p) return;
      mine.append(el('h3', 'wpp-book__title', 'Your position'), positionRow(p, markNow));
      const a = account();
      const provider = evmProvider();
      if (m && mode !== 'off' && a && provider && a.toLowerCase() === acct.address()?.toLowerCase()) {
        const close = el('button', 'wpp-mine__close', 'Close position');
        close.type = 'button';
        const said = el('p', 'wpp-detail__note');
        close.addEventListener('click', () => {
          close.disabled = true;
          void import('./walletPerpsTrade')
            .then((t) => t.closePosition({ market: m, size: p.size, mid: markNow ?? m.markPx, mode, account: a, provider }))
            .then((msg) => {
              if (msg) said.textContent = msg;
              acct.refresh();
            })
            .catch((e: unknown) => (said.textContent = e instanceof Error ? `Not closed: ${e.message.slice(0, 160)}` : 'Not closed.'))
            .finally(() => (close.disabled = false));
        });
        mine.append(close, said);
      }
    };
    drawMine();
    acct.onChange(() => detail?.coin === coin && drawMine());
    stops.push(
      stream.onMids((mids) => {
        if (mids[coin] === undefined) return;
        markNow = mids[coin]!;
        if (!mine.hidden) drawMine();
      }),
    );

    if (!m) detailView.append(top, el('p', 'wpp__empty', markets === null ? 'Loading the market…' : `${coin} is not a Hyperliquid perp market.`));
    else detailView.append(top, head, mine, tfs, chartHost, stats, bookBox, trade);
  }

  const startLive = (): void => {
    if (!refreshTimer) refreshTimer = setInterval(() => void load(), 15_000);
    stopMids ??= stream.onMids((mids) => {
      acct.setMids(mids);
      for (const [coin, cell] of priceCells) {
        const p = mids[coin];
        if (p !== undefined) cell.textContent = formatPrice(p);
      }
    });
  };
  const stopLive = (): void => {
    clearInterval(refreshTimer);
    refreshTimer = undefined;
    stopMids?.();
    stopMids = null;
  };

  return {
    show(hash) {
      visible = true;
      acct.setActive(true);
      const { coin } = perpsRoute(hash);
      root.dataset.perpsView = coin ? 'detail' : 'list';
      startLive();
      if (markets === null) void load().then(() => coin && openDetail(coin));
      if (coin) {
        if (markets !== null) openDetail(coin);
      } else {
        detail?.dispose();
        drawList();
      }
    },
    hide() {
      visible = false;
      acct.setActive(false);
      detail?.dispose();
      stopLive();
    },
  };
}
