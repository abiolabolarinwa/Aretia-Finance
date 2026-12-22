/**
 * GET /api/swings-market?src=pairs&chain=&addresses=a,b: prices for a handful of tokens from Aretia's own Market Indexer, answered in the
 * shape of DexScreener's /tokens/v1 list so the wallet's existing readers keep working. No outside price service is asked.
 */
import { overLimit } from './_rpcProxy.js';
import { chainConfig, isMiChain, type MiChain } from '../src/swings/mi/chains.js';
import { loadQuoteReference } from '../src/swings/mi/quoteReference.js';
import { storeFor } from './_marketIndexer.js';
import { postgrestReader } from '../src/swings/mi/marketList.js';
import { supabaseBase, supabaseHeaders } from '../src/swings/tokens/supabaseAuth.js';
import { fetchIndexPools } from '../src/swings/launchbox/indexMarkets.js';
import type { TokensInput, TokensOutput } from './_swingsTokens.js';

/** DexScreener's chain slugs, accepted as well as our own names. */
const SLUG: Readonly<Record<string, MiChain>> = { bsc: 'bnb', bnb: 'bnb', solana: 'solana', ethereum: 'ethereum', polygon: 'polygon', base: 'base', robinhood: 'robinhood' };
const MAX = 30;
const FRESH_MS = 30_000;
const cache = new Map<string, { at: number; body: string }>();
export const resetPairsCache = (): void => cache.clear();

const json = (status: number, body: string, headers: Record<string, string>): TokensOutput => ({ status, body, headers: { ...headers, 'content-type': 'application/json' } });

export async function handleMarketPairs(input: TokensInput): Promise<TokensOutput> {
  const base = { 'cache-control': 'no-store' };
  const chain = SLUG[String(input.query.chain ?? '')];
  const addrs = [...new Set(String(input.query.addresses ?? '').split(',').map((a) => a.trim()).filter((a) => /^[A-Za-z0-9]{20,64}$/.test(a)))].slice(0, MAX);
  if (!chain || !isMiChain(chain) || addrs.length === 0) return json(400, JSON.stringify({ error: 'bad-request' }), base);
  const key = `${chain}|${addrs.map((a) => (chain === 'solana' ? a : a.toLowerCase())).sort().join(',')}`;
  const ok = (body: string): TokensOutput => json(200, body, { ...base, 'cache-control': 'public, s-maxage=30, stale-while-revalidate=300' });
  const hit = cache.get(key);
  if (hit && input.now - hit.at < FRESH_MS) return ok(hit.body);
  if (overLimit(`pairs:${input.ip}`, input.now)) return hit ? ok(hit.body) : json(429, JSON.stringify({ error: 'rate-limit' }), { ...base, 'retry-after': '30' });
  const env = input.env as { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string; MI_DATA_URL?: string; MI_DATA_SERVICE_ROLE_KEY?: string };
  const own = Boolean(env.MI_DATA_URL?.trim() && env.MI_DATA_SERVICE_ROLE_KEY?.trim());
  const url = supabaseBase(own ? env.MI_DATA_URL : env.SUPABASE_URL);
  const k = (own ? env.MI_DATA_SERVICE_ROLE_KEY : env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!url || !k) return json(503, JSON.stringify({ error: 'not-configured' }), base);
  try {
    const map = await fetchIndexPools(postgrestReader(url, supabaseHeaders(k), input.fetchImpl, AbortSignal.timeout(8000)), chain, addrs, input.now);
    const pairs = [...map].map(([address, m]) => ({
      chainId: chain === 'bnb' ? 'bsc' : chain,
      dexId: m.pool.dex,
      url: m.pool.url,
      pairAddress: m.pool.address,
      baseToken: { address },
      quoteToken: { address: m.pool.quoteAddress ?? '', symbol: m.pool.quoteSymbol ?? '' },
      priceUsd: m.priceUsd !== null ? String(m.priceUsd) : undefined,
      priceChange: { h24: m.change24h ?? undefined },
      volume: { h24: m.volume24hUsd ?? undefined },
      liquidity: { usd: m.liquidityUsd ?? undefined },
      fdv: m.capUsd ?? undefined,
      source: 'aretia-index',
    }));
    // The coins pools are priced in (USDT, USDC, WBNB, WETH) are almost never a pool's first token, so the search above finds none of
    // them and a wallet's BNB, USDT or USDC had no dollar value (owner 2026-12-22). Dollar coins are a dollar; the network's own coin is
    // priced from its deepest dollar pool's latest stored trade, the same reference the charts use.
    const missing = addrs.filter((a) => !map.has(chain === 'solana' ? a : a.toLowerCase()));
    const quotes = chainConfig(chain).quoteTokens;
    const store = missing.length > 0 ? storeFor(env, input.fetchImpl, () => input.now) : null;
    const nowSec = Math.floor(input.now / 1000);
    for (const a of missing) {
      const q = quotes.find((x) => (chain === 'solana' ? x.address === a : x.address.toLowerCase() === a.toLowerCase()));
      if (!q) continue;
      let price: number | null = q.role === 'usd' ? 1 : null;
      if (price === null && store) price = (await loadQuoteReference(store, chain, q.address, nowSec - 7_200, nowSec + 60).catch(() => null))?.latest.price ?? null;
      if (price === null || !(price > 0)) continue;
      pairs.push({ chainId: chain === 'bnb' ? 'bsc' : chain, dexId: 'reference', url: '', pairAddress: '', baseToken: { address: a }, quoteToken: { address: '', symbol: 'USD' }, priceUsd: String(price), priceChange: { h24: undefined }, volume: { h24: undefined }, liquidity: { usd: 1e9 }, fdv: undefined, source: 'aretia-index' } as (typeof pairs)[number]);
    }
    const body = JSON.stringify(pairs);
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: input.now, body });
    return ok(body);
  } catch {
    return hit ? ok(hit.body) : json(502, JSON.stringify({ error: 'index' }), base);
  }
}
