/**
 * GET /api/swings-trades?chain=&pool=&token=: the recent trades of a pool for the Transactions table under the chart,
 * read from GeckoTerminal once by the server and shared. The same reasoning as the chart's candles (api/_swingsOhlcv.ts):
 * GeckoTerminal allows about 30 requests a minute per visitor, and the table refreshes while it is on screen, so asking
 * from every browser would spend each visitor's allowance. Here one fetch serves everyone: the answer is kept in the
 * server's memory for a few seconds (three), the CDN keeps it for the same time, simultaneous requests share one upstream
 * request, and if the source fails the last good answer (up to five minutes old) is returned and marked stale.
 *
 * The rows are cleaned here (src/swings/charts/trades.ts): a row with a missing or malformed field is dropped, and only
 * addresses and hashes of the expected shape are passed on. Only the pool's address and the network are sent upstream.
 */
import { overLimit } from './_rpcProxy.js';
import { isChainId } from '../src/swings/core/types.js';
import { GECKO_NETWORK } from '../src/swings/charts/pool.js';
import { parseTrades, type Trade } from '../src/swings/charts/trades.js';
import type { TokensInput, TokensOutput } from './_swingsTokens.js';
import { miTrades } from './_marketIndexer.js';

const POOL = /^[A-Za-z0-9]{20,100}$/;
/**
 * Kept short because the table checks every second and is meant to feel live. One upstream read per pool per this long
 * serves everyone, which is at most 20 a minute for a pool, under GeckoTerminal's 30 a minute; past that the last good
 * answer is served (marked stale), so a refusal never empties the table.
 */
const FRESH_MS = 3_000;
const STALE_MS = 5 * 60_000;
const MAX_ENTRIES = 400;

const answers = new Map<string, { at: number; trades: Trade[] }>();
const inFlight = new Map<string, Promise<Trade[]>>();
/** How long to wait before the one retry when the source refuses (a burst of requests is usually over in a second). */
let retryDelayMs = 800;

export function resetTradesCache(delayMs = 800): void {
  answers.clear();
  inFlight.clear();
  retryDelayMs = delayMs;
}

const json = (status: number, data: unknown, headers: Record<string, string>): TokensOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });

export async function handleTrades(input: TokensInput): Promise<TokensOutput> {
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  if (input.method !== 'GET') return json(405, { error: 'method' }, { ...headers, allow: 'GET' });
  const { chain = '', pool = '', token = 'base' } = input.query;
  if (!isChainId(chain) || !POOL.test(pool) || (token !== 'base' && token !== 'quote')) return json(400, { error: 'bad-request' }, headers);
  const key = `${chain}|${chain === 'solana' ? pool : pool.toLowerCase()}|${token}`;
  const ok = (trades: Trade[], stale: boolean): TokensOutput =>
    json(200, { trades, stale }, { ...headers, 'cache-control': stale ? 'no-store' : `public, s-maxage=${FRESH_MS / 1000}, stale-while-revalidate=${FRESH_MS / 500}` });

  const hit = answers.get(key);
  if (hit && input.now - hit.at < FRESH_MS) return ok(hit.trades, false);
  if (overLimit(`trades:${input.ip}`, input.now)) return hit ? ok(hit.trades, true) : json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '30' });

  // A pool Aretia's own Market Indexer follows is answered from the trades it stored from the chain; no outside service is asked.
  const own = await miTrades({ chain, pool, token, env: input.env, fetchImpl: input.fetchImpl, now: input.now });
  if (own) {
    if (answers.size >= MAX_ENTRIES) answers.clear();
    answers.set(key, { at: input.now, trades: own });
    return ok(own, false);
  }

  // Nothing stored for this pool yet: an empty table, never an outside service.
  return ok(hit?.trades ?? [], false);
}
