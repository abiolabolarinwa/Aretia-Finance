/**
 * Random and half-broken input for the code that reads what people type and what other services answer. The rule everywhere: a reader
 * gives a usable value or says no; it never throws something it did not mean to. The seed is fixed, so a run is the same every time.
 */
import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseFeed } from '../../api/_news.js';
import { parseOrder } from '../../api/_gasBuy.js';
import { formatUsdc, parseUsdc } from '../giftcard/networks.js';
import { parseRelayFees } from '../scripts/ownerAdminRelay.js';
import { parseUsd as moodUsd } from '../scripts/walletBalanceMood.js';
import { parseUsd } from '../scripts/walletCurrency.js';
import { tokensToRaw } from '../scripts/walletCurveCore.js';
import { sellUnits, tokenAmount } from '../scripts/walletEvmToSol.js';
import { parseUpdates } from '../scripts/walletLiveStream.js';
import { parseScanned } from '../scripts/walletQrScan.js';
import { checkSendInput } from '../scripts/walletSendInput.js';
import { fromSmallestUnit, toSmallestUnit } from '../scripts/walletTools.js';
import { parsePairDetail } from './charts/pairDetail.js';
import { parseTrades, readServerTrades } from './charts/trades.js';
import { applyLivePrice, barsFromTrades, createPoolDatafeed, hasWideRange, joinBars, livePriceFrom, metaFromBody, parseBars, priceScaleFor, recentStart, resetCandleStore, sideFromMeta, tameOutliers, type ChartStatus, type TvBar } from './charts/tvDatafeed.js';
import { resetUpstreamHealth } from './charts/upstreamHealth.js';
import { checkMove, checkWithdraw, MOVE_DESTINATION, MOVE_SOURCES, parseAmount, PERPS_DESTINATION, RELAY_CONTRACTS, RELAY_SOLVER, type MoveSource } from './perps/relayMove.js';

const RUNS = { seed: 20261227, numRuns: 400 } as const;
/** What a JSON answer can hold; "toString" and other awkward keys included. */
const anyJson = fc.jsonValue({ maxDepth: 4 });

/** `valid` with one randomly chosen part of it replaced by random JSON or taken out: close enough to real to get past the first checks. */
function broken(valid: unknown): fc.Arbitrary<unknown> {
  const paths: (string | number)[][] = [];
  const walk = (v: unknown, at: (string | number)[]): void => {
    if (at.length > 0) paths.push(at);
    if (typeof v === 'object' && v !== null) for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], [...at, Array.isArray(v) ? Number(k) : k]);
  };
  walk(valid, []);
  const awkward = fc.constantFrom<unknown>(null, '', '-1', '0', '1e400', 1e300, -1, {}, [], [null], { toString: 1, valueOf: 1 });
  return fc.tuple(fc.constantFrom(...paths), fc.oneof(anyJson, awkward), fc.boolean()).map(([path, value, drop]) => {
    const copy = structuredClone(valid) as Record<string | number, unknown>;
    let at = copy;
    for (const k of path.slice(0, -1)) at = at[k] as Record<string | number, unknown>;
    if (drop) delete at[path[path.length - 1]!];
    else at[path[path.length - 1]!] = value;
    return copy;
  });
}

describe('amounts people type', () => {
  const typed = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.string({ unit: fc.constantFrom(...'0123456789.,-+e $\u00a0\u0660'), maxLength: 40 }),
    fc.tuple(fc.nat(), fc.nat()).map(([a, b]) => `${a}.${b}`),
  );

  it('are read as an exact amount or refused, never misread', () => {
    fc.assert(
      fc.property(typed, fc.integer({ min: 0, max: 30 }), (text, decimals) => {
        const raw = toSmallestUnit(text, decimals);
        if (raw !== null) {
          expect(raw).toMatch(/^(0|[1-9]\d*)$/);
          expect(toSmallestUnit(fromSmallestUnit(BigInt(raw), decimals), decimals)).toBe(raw);
        }
        const units = tokensToRaw(text, decimals);
        expect(units === null || units > 0n).toBe(true);
        const move = parseAmount(text, decimals);
        expect(move === null || move > 0n).toBe(true);
        // Where both readers accept the text, they agree on the amount.
        if (units !== null && move !== null) expect(move).toBe(units);
        const gift = parseUsdc(text);
        if (gift !== null) expect(parseUsdc(formatUsdc(gift).replace(/,/g, ''))).toBe(gift);
      }),
      RUNS,
    );
  });

  it('round-trip for any whole number of units', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 2n ** 256n }), fc.integer({ min: 0, max: 30 }), (units, decimals) => {
        expect(toSmallestUnit(fromSmallestUnit(units, decimals), decimals)).toBe(units.toString());
      }),
      RUNS,
    );
  });

  it('never break the send form, the shown amounts or a scanned code', () => {
    fc.assert(
      fc.property(typed, typed, fc.option(fc.integer({ min: 0, max: 18 })), fc.option(fc.bigInt({ min: 0n }).map(String)), (target, amountText, decimals, balanceRaw) => {
        for (const to of [target, 'So11111111111111111111111111111111111111112']) {
          const problem = checkSendInput({ from: 'me', target: to, amountText, decimals, balanceRaw, symbol: 'SOL' });
          expect(problem === null || problem.length > 0).toBe(true);
        }
        for (const read of [moodUsd, parseUsd]) for (const t of [amountText, `$${amountText}`]) expect(Number.isFinite(read(t) ?? 0)).toBe(true);
        expect(typeof tokenAmount(amountText)).toBe('string');
        for (const link of [target, `solana:${target}`, `solana:So11111111111111111111111111111111111111112?amount=${amountText}`]) {
          const scanned = parseScanned(link);
          if (scanned?.amount) expect(Number(scanned.amount)).toBeGreaterThanOrEqual(0);
        }
      }),
      RUNS,
    );
  });

  it('sell no more of a token than is held', () => {
    fc.assert(
      fc.property(fc.double(), fc.double(), fc.bigInt({ min: -1n, max: 2n ** 128n }), (dollars, held, balance) => {
        const units = sellUnits(dollars, held, balance);
        expect(units === null || (units > 0n && units <= balance)).toBe(true);
      }),
      RUNS,
    );
  });
});

describe('Relay answers', () => {
  const ME = '0x' + '1'.repeat(40);
  const ROUTER = [...RELAY_CONTRACTS][0]!;
  const pad = (h: string): string => h.replace(/^0x/, '').padStart(64, '0');
  const ETH = MOVE_SOURCES.find((s) => s.chainId === 1)!;
  const AMOUNT = 10_000_000n;
  const step = (to: string, data: string) => ({ kind: 'transaction', items: [{ data: { to, data, value: '0', chainId: ETH.chainId, from: ME } }] });
  const sign = {
    kind: 'signature',
    items: [{ data: {
      sign: { signatureKind: 'eip712', primaryType: 'ReceiveWithAuthorization', domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: ETH.usdc }, types: { ReceiveWithAuthorization: [{ name: 'from', type: 'address' }] }, value: { from: ME, to: ROUTER, value: String(AMOUNT) } },
      post: { endpoint: '/execute/permits', body: { kind: 'eip3009' } },
    } }],
  };
  const quote = (steps: unknown[]) => ({ requestId: '0x' + 'ab'.repeat(32), details: { recipient: ME, currencyOut: { currency: { chainId: PERPS_DESTINATION.chainId, address: PERPS_DESTINATION.usdc }, amount: '990000000', minimumAmount: '980000000' } }, steps });
  const approved = quote([step(ETH.usdc, '0x095ea7b3' + pad(ROUTER) + pad(AMOUNT.toString(16))), step(ROUTER, '0x1234')]);
  const paid = quote([step(ETH.usdc, '0xa9059cbb' + pad(RELAY_SOLVER) + pad(AMOUNT.toString(16)))]);
  const signed = quote([sign]);

  /** Runs a checker: its result, or null when it refused. Any error that is not a refusal in plain words fails the test. */
  const refusedOr = <T>(run: () => T): T | null => {
    try {
      return run();
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(/Nothing was sent\.$/);
      return null;
    }
  };

  it('are accepted when whole', () => {
    expect(checkMove(approved, ETH, AMOUNT, ME).steps).toHaveLength(2);
    expect(checkMove(paid, ETH, AMOUNT, ME).steps).toHaveLength(1);
    expect(checkMove(signed, ETH, AMOUNT, ME).gasFree).toBe(true);
  });

  it('are refused in plain words when damaged, and never take more than was entered', () => {
    fc.assert(
      fc.property(fc.oneof(anyJson, broken(approved), broken(paid), broken(signed)), fc.constantFrom<MoveSource>(ETH, ...MOVE_SOURCES), (answer, source) => {
        const move = refusedOr(() => checkMove(answer, source, AMOUNT, ME));
        for (const s of move?.steps ?? []) {
          if (s.kind === 'sign') {
            expect(BigInt(String(s.typed.message.value)) <= AMOUNT).toBe(true);
            continue;
          }
          expect(s.chainId).toBe(source.chainId);
          expect(s.value).toBe('0x0');
          expect(s.to === source.usdc || RELAY_CONTRACTS.has(s.to)).toBe(true);
        }
        refusedOr(() => checkMove(answer, source, AMOUNT, ME, { chainId: 1, currency: ETH.usdc, recipient: ME }));
      }),
      { ...RUNS, numRuns: 1500 },
    );
  });

  it('for a withdrawal are refused in plain words when damaged', () => {
    const NONCE = 1790000000000;
    const RID = '0x' + 'ab'.repeat(32);
    const whole = { details: { recipient: ME, currencyOut: { currency: { chainId: MOVE_DESTINATION.chainId, address: MOVE_DESTINATION.usdc }, amount: '9900000', minimumAmount: '9800000' } }, steps: [
      { kind: 'signature', requestId: RID, items: [{ data: { sign: { primaryType: 'NonceMapping', domain: { name: 'RelayNonceMapping' }, types: { NonceMapping: [{ name: 'wallet', type: 'address' }] }, value: { wallet: ME, depositor: ME, nonce: NONCE, id: RID, chainId: 'hyperliquid' } }, post: { endpoint: '/authorize', body: { type: 'nonce-mapping', walletChainId: 1337, wallet: ME, nonce: NONCE, id: RID } } } }] },
      { kind: 'transaction', items: [{ data: { action: { type: 'sendAsset', parameters: { hyperliquidChain: 'Mainnet', sourceDex: '', destinationDex: '', fromSubAccount: '', token: 'USDC:0x' + '6d'.repeat(16), destination: ROUTER, amount: '10', nonce: NONCE } } } }] },
    ] };
    expect(checkWithdraw(whole, AMOUNT, ME).send).toMatchObject({ destination: ROUTER, amount: '10', nonce: NONCE });
    fc.assert(
      fc.property(fc.oneof({ weight: 1, arbitrary: anyJson }, { weight: 9, arbitrary: broken(whole) }), (answer) => {
        const w = refusedOr(() => checkWithdraw(answer, AMOUNT, ME));
        if (w) expect(w.send).toMatchObject({ amount: '10', nonce: NONCE });
      }),
      { ...RUNS, numRuns: 1500 },
    );
  });

  it('about fees never break the owner page', () => {
    const fees = { totalBalanceUsd: '3', availableBalanceUsd: '2', balances: [{ currency: { chainId: 1, symbol: 'USDC' }, amountFormatted: '3', amountUsd: '3' }] };
    fc.assert(
      fc.property(fc.oneof(anyJson, broken(fees)), (body) => {
        const r = parseRelayFees(body);
        expect(Number.isFinite(r.totalUsd) && Number.isFinite(r.availableUsd)).toBe(true);
      }),
      RUNS,
    );
  });
});

describe('the chart datafeed', () => {
  afterEach(() => {
    resetCandleStore();
    resetUpstreamHealth();
  });
  const T0 = 1_790_000_000;
  const row = fc.tuple(fc.integer({ min: 0, max: 400 }).map((i) => T0 - i * 900), ...[0, 1, 2, 3].map(() => fc.double({ min: 1e-12, max: 1e9, noNaN: true })), fc.double({ min: 0, max: 1e12, noNaN: true }));
  const candles = fc.record({
    data: fc.record({ attributes: fc.record({ ohlcv_list: fc.array(fc.oneof({ weight: 8, arbitrary: row as fc.Arbitrary<unknown> }, anyJson), { maxLength: 60 }) }) }),
    source: fc.constantFrom('aretia-index', 'geckoterminal', 'geckoterminal-stale', 'other'),
    unit: fc.constantFrom('usd', 'usd-converted'),
    reference: fc.oneof(fc.record({ label: fc.string(), price: fc.double(), at: fc.oneof(fc.double(), fc.constant(T0)) }), anyJson),
    lastTradeAt: fc.oneof(fc.double(), fc.constant(T0), anyJson),
  }, { requiredKeys: ['data'] });
  const inOrder = (bars: readonly TvBar[]): void => {
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!;
      expect([b.time, b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite)).toBe(true);
      expect(b.low <= b.high && b.low > 0 && b.volume >= 0).toBe(true);
      if (i > 0) expect(b.time).toBeGreaterThan(bars[i - 1]!.time);
    }
  };

  it('reads any candle answer into ordered, finite candles and a plain note', () => {
    fc.assert(
      fc.property(fc.oneof({ weight: 4, arbitrary: candles as fc.Arbitrary<unknown> }, anyJson), fc.constantFrom('base' as const, 'quote' as const), (body, side) => {
        const bars = parseBars(body);
        inOrder(bars);
        inOrder(joinBars(bars));
        inOrder(tameOutliers(bars));
        hasWideRange(bars);
        const from = recentStart(bars);
        expect(from === null || bars.some((b) => b.time === from)).toBe(true);
        expect(metaFromBody(body, 'aretia-index').note ?? '').not.toMatch(/Invalid|NaN|undefined/);
        expect(['base', 'quote']).toContain(sideFromMeta(body, 'So11111111111111111111111111111111111111112', side));
        const price = livePriceFrom(body, side, 'usd');
        expect(price === null || price > 0).toBe(true);
      }),
      RUNS,
    );
  });

  it('answers the chart once for every request, whatever the server sends', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof({ weight: 4, arbitrary: candles as fc.Arbitrary<unknown> }, anyJson), fc.constantFrom(200, 200, 200, 404, 500), fc.constantFrom('1', '15', '240', '1D', 'nope'), async (body, status, resolution) => {
        resetCandleStore();
        resetUpstreamHealth();
        const statuses: ChartStatus[] = [];
        const feed = createPoolDatafeed(
          { chain: 'solana', pool: 'P'.repeat(40), label: 'X / USD', source: 'aretia' },
          { fetchImpl: async () => new Response(JSON.stringify(body), { status }), viaServer: '/api/swings-ohlcv', now: () => T0 * 1000, hedgeMs: 1, serverRetryMs: 0, indexerHeadStartMs: 1, sleep: async () => undefined, onStatus: (s) => statuses.push(s), trackUnknown: false },
        );
        const answers = await new Promise<TvBar[][]>((resolve) => {
          const got: TvBar[][] = [];
          const done = (bars: TvBar[]): void => {
            got.push(bars);
            setTimeout(() => resolve(got), 0);
          };
          feed.getBars({} as never, resolution, { from: T0 - 86_400, to: T0, countBack: 300, firstDataRequest: true }, done, () => done([]));
        });
        expect(answers).toHaveLength(1);
        inOrder(answers[0]!);
        feed.zoomRange?.();
        feed.opened?.();
        if (resolution !== 'nope') expect(statuses).toHaveLength(1);
        // Candles that were sent reach the chart: a broken note or reference beside them must not cost the chart its data.
        if (status === 200 && resolution !== 'nope' && parseBars(body).some((b) => b.time <= T0 * 1000)) expect(answers[0]!.length).toBeGreaterThan(0);
      }),
      { ...RUNS, numRuns: 150 },
    );
  });

  it('reads trades, live prices and pair details without breaking', () => {
    const trade = { attributes: { block_timestamp: '2026-12-01T00:00:00Z', tx_hash: 'a'.repeat(40), tx_from_address: 'b'.repeat(40), from_token_amount: '1', to_token_amount: '2', price_from_in_usd: '2', price_to_in_usd: '1', kind: 'buy', volume_in_usd: '2' } };
    const ours = { trades: [{ t: T0 * 1000, kind: 'sell', usd: null, tokenAmount: 1, quoteAmount: 2, priceUsd: 3, trader: 'b'.repeat(40), tx: 'a'.repeat(40) }] };
    const pair = { pairs: [{ pairAddress: 'P'.repeat(40), dexId: 'raydium', baseToken: { symbol: 'A', name: 'Aa' }, quoteToken: { symbol: 'B' }, priceUsd: '1', priceNative: '2', liquidity: { usd: 1, base: 2, quote: 3 }, priceChange: { h1: 1 }, txns: { h1: { buys: 1, sells: 2 } }, volume: { h1: 5 }, pairCreatedAt: 1, info: { imageUrl: 'https://x.example/a.png', websites: [{ label: 'Site', url: 'https://x.example' }], socials: [{ type: 'twitter', url: 'https://x.example/t' }] } }] };
    fc.assert(
      fc.property(fc.oneof(anyJson, broken({ data: [trade, trade] })), fc.oneof(anyJson, broken(ours)), fc.oneof(anyJson, broken(pair)), fc.constantFrom('base' as const, 'quote' as const), (gecko, server, dex, side) => {
        for (const trades of [parseTrades(gecko, side), readServerTrades(server) ?? []]) for (const unit of ['usd', 'token'] as const) inOrder(barsFromTrades(trades, 900, unit));
        const d = parsePairDetail(dex, T0 * 1000);
        for (const l of d?.links ?? []) expect(l.url).toMatch(/^https:/);
        const price = livePriceFrom(dex, side, 'token');
        expect(price === null || price > 0).toBe(true);
      }),
      { ...RUNS, numRuns: 1000 },
    );
  });

  it('keeps the live candle in shape for any price', () => {
    const positive = fc.double({ min: 1e-300, max: 1e300, noNaN: true });
    fc.assert(
      fc.property(fc.array(positive, { maxLength: 20 }), fc.array(fc.nat(5), { minLength: 20, maxLength: 20 }), (prices, slots) => {
        let bar: TvBar | null = null;
        for (const [i, p] of prices.entries()) {
          bar = applyLivePrice(bar, p, slots[i]! * 900_000) ?? bar;
          expect(bar!.low <= Math.min(bar!.open, bar!.close) && bar!.high >= Math.max(bar!.open, bar!.close)).toBe(true);
          const scale = priceScaleFor(p);
          expect(Number.isFinite(scale) && scale >= 100).toBe(true);
        }
      }),
      RUNS,
    );
  });
});

describe('other answers from outside', () => {
  it('a news feed keeps its good items beside broken ones', () => {
    const good = '<item><title>Good</title><link>https://x.example/a</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item>';
    const piece = fc.oneof(fc.string(), fc.constantFrom('<item>', '</item>', '<title>', '</title>', '<link>', '&#', '&#x', ';', '&amp;', '<![CDATA[', ']]>'), fc.nat().map((n) => `&#${n};`), fc.nat().map((n) => `&#x${n.toString(16)};`));
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 12 }), (parts) => {
        const title = parts.join('').replace(/<\/?item>|<\/title>/g, '');
        const items = parseFeed(`${good}<item><title>${title}</title><link>https://x.example/b</link><pubDate>Tue, 01 Dec 2026 00:00:00 GMT</pubDate></item>`, 'x');
        expect(items[0]?.title).toBe('Good');
        parseFeed(parts.join(''), 'x');
      }),
      RUNS,
    );
  });

  it('a live stream event and a gas-free order are read or refused', () => {
    const key = `solana:${'a'.repeat(40)}`;
    const order = { from: '0x' + '1'.repeat(40), tokenOut: '0x' + '2'.repeat(40), salt: '0x' + '3'.repeat(64), amount: '1', minOut: '1', maxFee: '1', deadline: '1' };
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), broken([{ key, at: 1 }]).map((v) => JSON.stringify(v))), fc.oneof(anyJson, broken(order)), (data, o) => {
        for (const u of parseUpdates(data, new Set([key]))) expect(u.key).toBe(key);
        const read = parseOrder(o);
        expect(read === null || read.amount >= 0n).toBe(true);
      }),
      RUNS,
    );
  });
});
