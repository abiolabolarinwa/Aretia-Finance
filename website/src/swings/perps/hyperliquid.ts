/**
 * Hyperliquid perpetuals, read side (phase 1 of docs/PERPS_PLAN.md): the market list, candles and the order book, from Hyperliquid's public
 * info API, and live mid prices from its WebSocket. Nothing here signs or sends anything. Every number Hyperliquid returns is a decimal
 * string; each is parsed and checked here, and a row that does not make sense is left out rather than shown wrong.
 */

export const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';
export const HL_WS_URL = 'wss://api.hyperliquid.xyz/ws';
export const HL_TESTNET_INFO_URL = 'https://api.hyperliquid-testnet.xyz/info';
export const HL_TESTNET_WS_URL = 'wss://api.hyperliquid-testnet.xyz/ws';

export interface PerpMarket {
  /** Hyperliquid's name for the market, such as "BTC" (also the coin the order book and candles are asked for by). */
  coin: string;
  /** The market's index in Hyperliquid's universe (orders name the market by it). */
  asset: number;
  szDecimals: number;
  maxLeverage: number;
  onlyIsolated: boolean;
  markPx: number;
  midPx: number | null;
  oraclePx: number | null;
  prevDayPx: number | null;
  /** Change over 24 hours, in percent, from the previous day's price to the mark price. */
  change24h: number | null;
  /** Funding paid each hour by longs to shorts (negative: shorts pay longs), as a fraction (0.0001 = 0.01%). */
  fundingHourly: number | null;
  /** Open interest in US dollars (contracts x mark price). */
  openInterestUsd: number | null;
  volume24hUsd: number | null;
}

export interface PerpCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BookLevel {
  px: number;
  sz: number;
  orders: number;
}

export interface PerpBook {
  coin: string;
  time: number;
  bids: BookLevel[];
  asks: BookLevel[];
}

const num = (v: unknown): number | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

/** Reads Hyperliquid's `metaAndAssetCtxs` answer into markets, leaving out delisted ones and any with no usable price. Pure. */
export function parseMarkets(body: unknown): PerpMarket[] {
  if (!Array.isArray(body) || body.length < 2) return [];
  const meta = body[0] as { universe?: unknown } | null;
  const ctxs = body[1];
  if (!meta || !Array.isArray(meta.universe) || !Array.isArray(ctxs)) return [];
  const out: PerpMarket[] = [];
  meta.universe.forEach((u: unknown, asset: number) => {
    const m = u as { name?: unknown; szDecimals?: unknown; maxLeverage?: unknown; onlyIsolated?: unknown; isDelisted?: unknown } | null;
    const c = ctxs[asset] as Record<string, unknown> | undefined;
    if (!m || !c || m.isDelisted === true || typeof m.name !== 'string' || !/^[A-Za-z0-9:_-]{1,32}$/.test(m.name)) return;
    const markPx = pos(c.markPx);
    const szDecimals = num(m.szDecimals);
    const maxLeverage = num(m.maxLeverage);
    if (markPx === null || szDecimals === null || maxLeverage === null || maxLeverage < 1) return;
    const prevDayPx = pos(c.prevDayPx);
    const oi = num(c.openInterest);
    out.push({
      coin: m.name,
      asset,
      szDecimals,
      maxLeverage,
      onlyIsolated: m.onlyIsolated === true,
      markPx,
      midPx: pos(c.midPx),
      oraclePx: pos(c.oraclePx),
      prevDayPx,
      change24h: prevDayPx !== null ? ((markPx - prevDayPx) / prevDayPx) * 100 : null,
      fundingHourly: num(c.funding),
      openInterestUsd: oi !== null && oi >= 0 ? oi * markPx : null,
      volume24hUsd: (() => {
        const v = num(c.dayNtlVlm);
        return v !== null && v >= 0 ? v : null;
      })(),
    });
  });
  return out;
}

/** Hyperliquid's candle intervals for the chart's timeframes. */
export const CANDLE_INTERVALS: Readonly<Record<string, { hl: string; ms: number }>> = {
  '1': { hl: '1m', ms: 60_000 },
  '5': { hl: '5m', ms: 300_000 },
  '15': { hl: '15m', ms: 900_000 },
  '60': { hl: '1h', ms: 3_600_000 },
  '240': { hl: '4h', ms: 14_400_000 },
  '1D': { hl: '1d', ms: 86_400_000 },
};

/** Reads a `candleSnapshot` answer into candles, oldest first, leaving out any that does not add up. Pure. */
export function parseCandles(body: unknown): PerpCandle[] {
  if (!Array.isArray(body)) return [];
  const byTime = new Map<number, PerpCandle>();
  for (const row of body) {
    const r = row as Record<string, unknown> | null;
    if (!r) continue;
    const time = num(r.t);
    const open = pos(r.o);
    const high = pos(r.h);
    const low = pos(r.l);
    const close = pos(r.c);
    const volume = num(r.v);
    if (time === null || open === null || high === null || low === null || close === null || high < low) continue;
    byTime.set(time, { time, open, high, low, close, volume: volume !== null && volume > 0 ? volume : 0 });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** Reads an `l2Book` answer: bids best (highest) first, asks best (lowest) first. Pure. */
export function parseBook(body: unknown, depth = 12): PerpBook | null {
  const b = body as { coin?: unknown; time?: unknown; levels?: unknown } | null;
  if (!b || typeof b.coin !== 'string' || !Array.isArray(b.levels) || b.levels.length < 2) return null;
  const side = (rows: unknown): BookLevel[] =>
    (Array.isArray(rows) ? rows : [])
      .map((l) => {
        const v = l as Record<string, unknown> | null;
        const px = pos(v?.px);
        const sz = pos(v?.sz);
        const n = num(v?.n);
        return px !== null && sz !== null ? { px, sz, orders: n !== null && n > 0 ? n : 1 } : null;
      })
      .filter((l): l is BookLevel => l !== null)
      .slice(0, depth);
  const bids = side(b.levels[0]).sort((x, y) => y.px - x.px);
  const asks = side(b.levels[1]).sort((x, y) => x.px - y.px);
  return { coin: b.coin, time: num(b.time) ?? Date.now(), bids, asks };
}

/** Funding as people read it: the hourly rate in percent, and the same rate over a year (it is paid every hour). Pure. */
export function fundingView(hourly: number | null): { hourlyPct: number; yearlyPct: number } | null {
  if (hourly === null) return null;
  return { hourlyPct: hourly * 100, yearlyPct: hourly * 24 * 365 * 100 };
}

export type MarketSort = 'volume' | 'gainers' | 'losers' | 'funding' | 'oi' | 'name';

/** Orders markets for the list. Pure. */
export function sortMarkets(rows: readonly PerpMarket[], by: MarketSort): PerpMarket[] {
  const v = (n: number | null): number => (n === null ? -Infinity : n);
  const out = [...rows];
  if (by === 'volume') out.sort((a, b) => v(b.volume24hUsd) - v(a.volume24hUsd));
  else if (by === 'gainers') out.sort((a, b) => v(b.change24h) - v(a.change24h));
  else if (by === 'losers') out.sort((a, b) => (a.change24h ?? Infinity) - (b.change24h ?? Infinity));
  else if (by === 'funding') out.sort((a, b) => Math.abs(b.fundingHourly ?? 0) - Math.abs(a.fundingHourly ?? 0));
  else if (by === 'oi') out.sort((a, b) => v(b.openInterestUsd) - v(a.openInterestUsd));
  else out.sort((a, b) => a.coin.localeCompare(b.coin));
  return out;
}

export interface HlClient {
  markets(signal?: AbortSignal): Promise<PerpMarket[]>;
  candles(coin: string, interval: string, from: number, to: number, signal?: AbortSignal): Promise<PerpCandle[]>;
  book(coin: string, signal?: AbortSignal): Promise<PerpBook | null>;
}

/** The info API over fetch. `testnet` reads Hyperliquid's test network instead. */
export function createHlClient(o: { fetchImpl?: typeof fetch; testnet?: boolean; timeoutMs?: number } = {}): HlClient {
  const f = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const url = o.testnet ? HL_TESTNET_INFO_URL : HL_INFO_URL;
  const post = async (body: unknown, signal?: AbortSignal): Promise<unknown> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 10_000);
    const onAbort = (): void => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      if (!res.ok) throw new Error(`Hyperliquid answered ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
  return {
    markets: async (signal) => parseMarkets(await post({ type: 'metaAndAssetCtxs' }, signal)),
    candles: async (coin, interval, from, to, signal) => {
      const iv = CANDLE_INTERVALS[interval];
      if (!iv) throw new Error(`No ${interval} candles`);
      return parseCandles(await post({ type: 'candleSnapshot', req: { coin, interval: iv.hl, startTime: Math.floor(from), endTime: Math.floor(to) } }, signal));
    },
    book: async (coin, signal) => parseBook(await post({ type: 'l2Book', coin }, signal)),
  };
}

/** One trade in a market: who took liquidity (buy = a buyer lifted the ask), price, size and when. */
export interface PerpTrade {
  side: 'buy' | 'sell';
  px: number;
  sz: number;
  time: number;
  id: string;
}

/** Reads a `trades` message: Hyperliquid's side "B" is a buy, "A" a sell. Anything malformed is dropped. Pure. */
export function parseTrades(body: unknown): PerpTrade[] {
  if (!Array.isArray(body)) return [];
  const out: PerpTrade[] = [];
  for (const t of body as Record<string, unknown>[]) {
    const px = Number(t?.px);
    const sz = Number(t?.sz);
    const time = Number(t?.time);
    if (!(px > 0) || !(sz > 0) || !Number.isFinite(time) || (t.side !== 'B' && t.side !== 'A')) continue;
    out.push({ side: t.side === 'B' ? 'buy' : 'sell', px, sz, time, id: String(t.tid ?? t.hash ?? `${time}:${px}:${sz}`) });
  }
  return out;
}

/** The middle of a `bbo` message's best bid and best ask, or the one side there is; null when neither is a price. Pure. */
export function bboMid(d: unknown): number | null {
  const sides = (d as { bbo?: unknown } | null)?.bbo;
  if (!Array.isArray(sides)) return null;
  const px = sides.map((x) => pos((x as { px?: unknown } | null)?.px)).filter((n): n is number => n !== null);
  return px.length === 0 ? null : px.reduce((a, b) => a + b, 0) / px.length;
}

export interface HlStream {
  /** Live mid prices for every market, as they change. */
  onMids(fn: (mids: Record<string, number>) => void): () => void;
  /**
   * Live price of one market: the middle of its best bid and best ask, about ten times a second. Hyperliquid's all-markets feed
   * (onMids) only sends every few seconds, so a price someone is looking at uses this.
   */
  onPrice(coin: string, fn: (px: number) => void): () => void;
  /** Live candles of one market and interval. */
  onCandle(coin: string, interval: string, fn: (c: PerpCandle) => void): () => void;
  /** Live order book of one market. */
  onBook(coin: string, fn: (b: PerpBook) => void): () => void;
  /** Live trades of one market, newest last in each batch (Hyperliquid sends its recent trades first, then each new one). */
  onTrades(coin: string, fn: (t: PerpTrade[]) => void): () => void;
  close(): void;
}

/**
 * One WebSocket to Hyperliquid, shared by everything on the page, that reconnects by itself (1s, 2s, 4s, up to 30s) and subscribes again
 * to whatever is still wanted. It is opened on the first subscription and closed when the last one goes.
 */
export function createHlStream(o: { testnet?: boolean; WebSocketImpl?: typeof WebSocket; pollMidsMs?: number } = {}): HlStream {
  const WS = o.WebSocketImpl ?? WebSocket;
  type Sub = { key: string; msg: Record<string, unknown>; fns: Set<(data: unknown) => void> };
  const subs = new Map<string, Sub>();
  let ws: WebSocket | null = null;
  let retry = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  let lastMsg = 0;

  const send = (m: unknown): void => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  };
  const open = (): void => {
    if (closed || ws || subs.size === 0) return;
    const sock = new WS(o.testnet ? HL_TESTNET_WS_URL : HL_WS_URL);
    ws = sock;
    sock.onopen = () => {
      retry = 0;
      lastMsg = Date.now();
      for (const s of subs.values()) send({ method: 'subscribe', subscription: s.msg });
      // Hyperliquid closes an idle connection after a minute: a ping keeps it open.
      ping = setInterval(() => send({ method: 'ping' }), 50_000);
    };
    sock.onmessage = (ev) => {
      lastMsg = Date.now();
      let m: { channel?: string; data?: Record<string, unknown> | Record<string, unknown>[] };
      try {
        m = JSON.parse(String(ev.data)) as typeof m;
      } catch {
        return;
      }
      const d = m.data;
      if (!d) return;
      const one = (Array.isArray(d) ? d[0] : d) ?? {};
      const key =
        m.channel === 'allMids'
          ? 'allMids'
          : m.channel === 'candle'
            ? `candle:${String(one.s)}:${String(one.i)}`
            : m.channel === 'bbo'
              ? `bbo:${String(one.coin)}`
            : m.channel === 'l2Book'
              ? `l2Book:${String(one.coin)}`
              : m.channel === 'trades' && Array.isArray(d) && d.length > 0
                ? `trades:${String(one.coin)}`
                : null;
      const s = key ? subs.get(key) : undefined;
      if (s) for (const fn of s.fns) fn(d);
    };
    sock.onclose = () => {
      clearInterval(ping);
      if (ws !== sock) return; // an old socket dropped on purpose: a new one is already open
      ws = null;
      if (closed || subs.size === 0) return;
      const wait = Math.min(30_000, 1000 * 2 ** retry++);
      timer = setTimeout(open, wait);
    };
    sock.onerror = () => sock.close();
  };
  // Back in the app after a while: a phone often kills the connection without telling the page, or a reconnect is waiting out a long
  // back-off. Either way prices would stand still, so a quiet or closed connection is replaced at once.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || closed || subs.size === 0) return;
      const open1 = ws && ws.readyState === 1;
      if (open1 && Date.now() - lastMsg < 5_000) return;
      clearTimeout(timer);
      clearInterval(ping);
      const old = ws;
      ws = null;
      retry = 0;
      if (old) {
        old.onmessage = null;
        try { old.close(); } catch { /* already gone */ }
      }
      open();
    });
  }
  const subscribe = (key: string, msg: Record<string, unknown>, fn: (data: unknown) => void): (() => void) => {
    let s = subs.get(key);
    if (!s) {
      s = { key, msg, fns: new Set() };
      subs.set(key, s);
      send({ method: 'subscribe', subscription: msg });
    }
    s.fns.add(fn);
    open();
    return () => {
      const cur = subs.get(key);
      if (!cur) return;
      cur.fns.delete(fn);
      if (cur.fns.size > 0) return;
      subs.delete(key);
      send({ method: 'unsubscribe', subscription: msg });
      if (subs.size === 0) {
        clearTimeout(timer);
        ws?.close();
      }
    };
  };
  const readMids = (d: unknown): Record<string, number> => {
    const mids = ((d as { mids?: Record<string, unknown> } | null)?.mids ?? d ?? {}) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(mids)) {
      const n = pos(v);
      if (n !== null) out[k] = n;
    }
    return out;
  };
  // Hyperliquid's all-markets feed only sends every few seconds: while anyone listens, every price is also read once a second
  // (one small request, weight 2 of Hyperliquid's 1200 a minute) and handed to the same listeners. Off in tests (a fake socket).
  const pollMs = o.pollMidsMs ?? (o.WebSocketImpl ? 0 : 1000);
  const midListeners = new Set<(m: Record<string, number>) => void>();
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let polling = false;
  const pollOnce = async (): Promise<void> => {
    if (polling || (typeof document !== 'undefined' && document.hidden)) return;
    polling = true;
    try {
      const res = await fetch(o.testnet ? HL_TESTNET_INFO_URL : HL_INFO_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }) });
      if (!res.ok) return;
      const out = readMids(await res.json());
      if (Object.keys(out).length > 0) for (const fn of [...midListeners]) fn(out);
    } catch {
      // the socket feed carries on
    } finally {
      polling = false;
    }
  };
  return {
    onMids: (fn) => {
      const stopWs = subscribe('allMids', { type: 'allMids' }, (d) => fn(readMids(d)));
      if (pollMs <= 0 || typeof fetch !== 'function') return stopWs;
      midListeners.add(fn);
      pollTimer ??= setInterval(() => void pollOnce(), pollMs);
      return () => {
        stopWs();
        midListeners.delete(fn);
        if (midListeners.size === 0 && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = undefined;
        }
      };
    },
    onPrice: (coin, fn) =>
      subscribe(`bbo:${coin}`, { type: 'bbo', coin }, (d) => {
        const px = bboMid(d);
        if (px !== null) fn(px);
      }),
    onCandle: (coin, interval, fn) => {
      const iv = CANDLE_INTERVALS[interval];
      if (!iv) return () => undefined;
      return subscribe(`candle:${coin}:${iv.hl}`, { type: 'candle', coin, interval: iv.hl }, (d) => {
        const [c] = parseCandles([d]);
        if (c) fn(c);
      });
    },
    onBook: (coin, fn) =>
      subscribe(`l2Book:${coin}`, { type: 'l2Book', coin }, (d) => {
        const b = parseBook(d);
        if (b) fn(b);
      }),
    onTrades: (coin, fn) =>
      subscribe(`trades:${coin}`, { type: 'trades', coin }, (d) => {
        const t = parseTrades(d);
        if (t.length > 0) fn(t);
      }),
    close: () => {
      closed = true;
      clearTimeout(timer);
      subs.clear();
      ws?.close();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------- phase 2: an account

export interface PerpPosition {
  coin: string;
  /** Signed size in the coin: positive long, negative short. */
  size: number;
  side: 'long' | 'short';
  entryPx: number;
  positionValue: number;
  unrealizedPnl: number;
  /** Return on the margin used, in percent. */
  roePct: number | null;
  liquidationPx: number | null;
  leverage: { type: 'cross' | 'isolated'; value: number };
  marginUsed: number;
  fundingSinceOpen: number | null;
}

export interface PerpAccount {
  accountValue: number;
  withdrawable: number;
  marginUsed: number;
  positions: PerpPosition[];
  time: number;
}

export interface PerpOrder {
  coin: string;
  side: 'buy' | 'sell';
  limitPx: number;
  size: number;
  origSize: number;
  type: string;
  reduceOnly: boolean;
  trigger: { px: number; condition: string } | null;
  oid: number;
  time: number;
}

export interface PerpFill {
  coin: string;
  px: number;
  size: number;
  side: 'buy' | 'sell';
  /** Hyperliquid's own words for it: "Open Long", "Close Short" and so on. */
  dir: string;
  closedPnl: number;
  fee: number;
  time: number;
  hash: string;
}

/** A Hyperliquid account address: 0x and 40 hex characters. Pure. */
export const isHlAddress = (a: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(a.trim());

/** Reads `clearinghouseState` into the account's value, free margin and open positions. Pure. */
export function parseAccount(body: unknown): PerpAccount | null {
  const b = body as { marginSummary?: Record<string, unknown>; withdrawable?: unknown; assetPositions?: unknown; time?: unknown } | null;
  if (!b || !b.marginSummary) return null;
  const accountValue = num(b.marginSummary.accountValue);
  if (accountValue === null) return null;
  const positions: PerpPosition[] = [];
  for (const ap of Array.isArray(b.assetPositions) ? b.assetPositions : []) {
    const p = (ap as { position?: Record<string, unknown> } | null)?.position;
    if (!p || typeof p.coin !== 'string') continue;
    const size = num(p.szi);
    const entryPx = pos(p.entryPx);
    if (size === null || size === 0 || entryPx === null) continue;
    const lev = p.leverage as { type?: unknown; value?: unknown } | undefined;
    const levValue = num(lev?.value);
    const roe = num(p.returnOnEquity);
    const funding = (p.cumFunding as { sinceOpen?: unknown } | undefined)?.sinceOpen;
    positions.push({
      coin: p.coin,
      size,
      side: size > 0 ? 'long' : 'short',
      entryPx,
      positionValue: num(p.positionValue) ?? Math.abs(size) * entryPx,
      unrealizedPnl: num(p.unrealizedPnl) ?? 0,
      roePct: roe === null ? null : roe * 100,
      liquidationPx: pos(p.liquidationPx),
      leverage: { type: lev?.type === 'isolated' ? 'isolated' : 'cross', value: levValue ?? 1 },
      marginUsed: num(p.marginUsed) ?? 0,
      // Hyperliquid counts funding the account paid as positive; shown as money received, so its sign is turned round.
      fundingSinceOpen: (() => {
        const f = num(funding);
        return f === null ? null : -f;
      })(),
    });
  }
  return { accountValue, withdrawable: num(b.withdrawable) ?? 0, marginUsed: num(b.marginSummary.totalMarginUsed) ?? 0, positions, time: num(b.time) ?? Date.now() };
}

/** Reads `frontendOpenOrders`, newest first. Pure. */
export function parseOpenOrders(body: unknown): PerpOrder[] {
  if (!Array.isArray(body)) return [];
  const out: PerpOrder[] = [];
  for (const o of body) {
    const r = o as Record<string, unknown> | null;
    if (!r || typeof r.coin !== 'string') continue;
    const limitPx = num(r.limitPx);
    const size = num(r.sz);
    const oid = num(r.oid);
    if (limitPx === null || size === null || oid === null) continue;
    const triggerPx = pos(r.triggerPx);
    out.push({
      coin: r.coin,
      side: r.side === 'B' ? 'buy' : 'sell',
      limitPx,
      size,
      origSize: num(r.origSz) ?? size,
      type: typeof r.orderType === 'string' ? r.orderType : 'Limit',
      reduceOnly: r.reduceOnly === true,
      trigger: r.isTrigger === true && triggerPx !== null ? { px: triggerPx, condition: typeof r.triggerCondition === 'string' ? r.triggerCondition : '' } : null,
      oid,
      time: num(r.timestamp) ?? 0,
    });
  }
  return out.sort((a, b) => b.time - a.time);
}

/** Reads `userFills`, newest first, at most `limit`. Pure. */
export function parseFills(body: unknown, limit = 100): PerpFill[] {
  if (!Array.isArray(body)) return [];
  const out: PerpFill[] = [];
  for (const f of body) {
    const r = f as Record<string, unknown> | null;
    if (!r || typeof r.coin !== 'string') continue;
    const px = pos(r.px);
    const size = pos(r.sz);
    const time = num(r.time);
    if (px === null || size === null || time === null) continue;
    out.push({ coin: r.coin, px, size, side: r.side === 'B' ? 'buy' : 'sell', dir: typeof r.dir === 'string' ? r.dir : '', closedPnl: num(r.closedPnl) ?? 0, fee: num(r.fee) ?? 0, time, hash: typeof r.hash === 'string' ? r.hash : '' });
  }
  return out.sort((a, b) => b.time - a.time).slice(0, limit);
}

/** Unrealised profit or loss of a position at price `px`: size x (price - entry). Pure. */
export const pnlAt = (p: Pick<PerpPosition, 'size' | 'entryPx'>, px: number): number => p.size * (px - p.entryPx);

export interface HlAccountClient {
  account(user: string, signal?: AbortSignal): Promise<PerpAccount | null>;
  openOrders(user: string, signal?: AbortSignal): Promise<PerpOrder[]>;
  fills(user: string, signal?: AbortSignal): Promise<PerpFill[]>;
}

/** Reads of one account through the same info API (all public). */
export function createHlAccountClient(o: { fetchImpl?: typeof fetch; testnet?: boolean } = {}): HlAccountClient {
  const f = o.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const url = o.testnet ? HL_TESTNET_INFO_URL : HL_INFO_URL;
  const post = async (body: unknown, signal?: AbortSignal): Promise<unknown> => {
    const res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    if (!res.ok) throw new Error(`Hyperliquid answered ${res.status}`);
    return res.json();
  };
  const user = (u: string): string => {
    if (!isHlAddress(u)) throw new Error('Not a Hyperliquid address');
    return u.trim().toLowerCase();
  };
  return {
    account: async (u, s) => parseAccount(await post({ type: 'clearinghouseState', user: user(u) }, s)),
    openOrders: async (u, s) => parseOpenOrders(await post({ type: 'frontendOpenOrders', user: user(u) }, s)),
    fills: async (u, s) => parseFills(await post({ type: 'userFills', user: user(u) }, s)),
  };
}
