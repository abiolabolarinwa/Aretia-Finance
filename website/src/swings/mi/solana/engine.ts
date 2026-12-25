/**
 * The Solana indexing engine: one adapter (Raydium CPMM or Orca Whirlpools) per run.
 *
 * Discovery: the signatures of the accounts only pool creation touches (see indexer/solanaIndexer.ts) are listed since the last
 * run's cursor, their transactions fetched at `finalized` commitment, and the creation instruction decoded exactly. Swaps: for the
 * pools it follows, the signatures of the pool's quote token account are listed since that pool's cursor and each transaction is
 * decoded from the balance changes of the pool's two token accounts, the same for every venue (store/swaps.ts).
 *
 * Properties, each with a test in engine.test.ts:
 *  - finalized only, so there is no reorg to undo; failed transactions are ignored;
 *  - every cursor moves only after the data it covers was written; writes are idempotent, so a crash re-reads and duplicates nothing;
 *  - a creation window or a pool with more signatures than one run can read is paged back to the cursor, and if it still cannot
 *    reach it that is counted as `truncated` in health instead of being hidden;
 *  - amounts are bigints; prices are decimal-safe strings; USD only where the quote is a dollar stablecoin or SOL's price was read
 *    from the chain (Orca's SOL/USDC whirlpool).
 */
import type { MiChainConfig } from '../chains.js';
import { evaluate, FOLLOWED_STATES, type ListingRules } from '../lifecycle.js';
import { parseRaw, priceString, PRICE_SCALE, scaledToString } from '../math.js';
import type { LaunchLookup } from '../engine.js';
import { MAINTAIN_EVERY_MS, type RunReport } from '../engine.js';
import { RpcError, type Read } from '../rpc.js';
import { computeStats, RECENT_TRADE_LIMIT } from '../stats.js';
import type { MiStore } from '../store.js';
import { poolKeyOf, tokenKeyOf, type AdapterHealth, type MiPool, type MiToken, type MiTrade } from '../types.js';
import { cleanText } from '../../tokens/safeText.js';
import { poolsCreatedIn, type CreatedPool } from '../../indexer/solanaIndexer.js';
import { decodeSolanaSwap, type ParsedTx, type TrackedPool } from '../../store/swaps.js';
import type { SolanaAdapterSpec } from '../dexes.js';
import { ammV4PoolsCreatedIn } from './ammv4.js';
import type { VaultGate } from './gate.js';
import { pumpswapPoolsCreatedIn } from './pumpswap.js';
import { fromBase64, isSolanaAddress, metadataAddress, parseMetadata, parseMint, parseToken2022Metadata, parseWhirlpool, tokenAmount, whirlpoolPriceScaled } from './accounts.js';

export interface SolDeps {
  spec: SolanaAdapterSpec;
  chain: MiChainConfig;
  rpc: Read;
  store: MiStore;
  rules: ListingRules;
  now: () => number;
  launch?: LaunchLookup | null;
  /** Dollar value of one SOL, or null when it could not be read from the chain. */
  nativeUsd?: () => Promise<number | null>;
  budgetMs?: number;
  /** Signatures read per anchor account per page, and pages. */
  sigPage?: number;
  sigPages?: number;
  /** Pages of signatures a pool's follow may read back to its cursor (default 6). */
  followPages?: number;
  /** Creation transactions decoded per run. */
  maxCreationTx?: number;
  followNewest?: number;
  followRecent?: number;
  /** Also followed: the deepest pools by liquidity, which are neither new nor recently traded in the index, so no trades of theirs were being recorded. */
  followDeep?: number;
  /** Signatures read per pool per run. */
  swapSigs?: number;
  /** How sure the chain must be of the swaps read for a followed pool (default `finalized`). The watched-pools task uses `confirmed` to be seconds behind, not a quarter of a minute. */
  commitment?: Commitment;
  /** When set, a followed pool is read only if its quote vault's balance moved since it was last followed (one node call for 100 pools; see gate.ts). */
  gate?: VaultGate;
}

interface TxJson extends ParsedTx {
  slot?: number;
  transaction?: { message?: { instructions?: unknown[]; accountKeys?: ({ pubkey?: string; signer?: boolean } | string)[] } };
}

export interface SigInfo {
  signature: string;
  blockTime?: number | null;
  slot?: number;
  err?: unknown;
}

const TX_OPTS = { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized' } as const;

/** How sure the chain must be of a block before it is read: `finalized` (about 13 seconds behind) or `confirmed` (about 1 to 2 seconds). */
export type Commitment = 'finalized' | 'confirmed';

/** A node's own way of saying it does not have the transaction ("Transaction <signature> not found"). Not a failure of the run. */
const TX_MISSING = /not found|could not be found|no transaction|missing in long-term storage|was skipped/i;
/** Reads before a transaction is called missing. Each goes through the RPC pool, which tries a different node. */
export const TX_ATTEMPTS = 3;
/** A listed, finalized signature whose transaction no node returns after this long is not coming (nodes that lag catch up within minutes). */
export const TX_GRACE_SECONDS = 1800;

/** The first two code lines of an error's stack, with folders removed from each: enough to say which function a failure came from. */
export function stackOrigin(e: Error): string {
  return (e.stack ?? '')
    .split('\n')
    .filter((l) => /^\s+at /.test(l))
    .slice(0, 2)
    .map((l) => l.trim().replace(/^at /, '').replace(/\(.*[\\/]/, '('))
    .join(' < ');
}

/**
 * The signatures of an address, newest first. When the read stops at a signature (`until`: where the last read ended) and the nodes answer
 * "Transaction <signature> not found" (they do not know that signature, as when they lag or have dropped it), the read is repeated without it:
 * a window of the newest signatures, which the trade store de-duplicates, instead of the same failure on every run (the stalest pool is tried
 * first, so one such cursor otherwise fails its whole venue for good).
 */
export async function signaturesFor(rpc: Read, address: string, params: Record<string, unknown>): Promise<SigInfo[]> {
  try {
    return (await rpc('getSignaturesForAddress', [address, params])) as SigInfo[];
  } catch (e) {
    if ((!params.until && !params.before) || !(e instanceof Error) || !/not found/i.test(e.message)) throw e;
    // Either marker may be the one the node does not know (`before` too: the nodes behind the pool do not all hold the same history).
    // First without `until`, keeping the page position; if that still fails, the newest window with neither.
    const { until: _lost, ...rest } = params;
    void _lost;
    if (params.until) {
      try {
        return (await rpc('getSignaturesForAddress', [address, rest])) as SigInfo[];
      } catch (again) {
        if (!rest.before || !(again instanceof Error) || !/not found/i.test(again.message)) throw again;
      }
    }
    const { before: _gone, ...newest } = rest;
    void _gone;
    return (await rpc('getSignaturesForAddress', [address, newest])) as SigInfo[];
  }
}

/** A signature that was skipped, kept as a note in the adapter's health so a missing trade is visible and can be re-read by hand. */
export interface SkippedTx {
  signature: string;
  pool: string | null;
}

/**
 * The transaction, or null when the nodes do not have it. A node saying "not found" (as an error or as a null answer) is asked again,
 * up to TX_ATTEMPTS times; any other error (a transport failure, a rate limit with no node left) still fails the run, because that is a
 * real outage and not a missing transaction.
 */
export async function readTx(rpc: Read, signature: string, commitment: Commitment = 'finalized'): Promise<TxJson | null> {
  const opts = commitment === 'finalized' ? TX_OPTS : { ...TX_OPTS, commitment };
  for (let i = 0; i < TX_ATTEMPTS; i++) {
    try {
      const tx = (await rpc('getTransaction', [signature, opts])) as TxJson | null;
      if (tx) return tx;
    } catch (e) {
      // "Transaction <signature> not found" is a node saying it has not seen the transaction yet, whichever way the pool filed the error: it must not
      // fail the whole venue's run (and, with the stalest pool read first, the same pool would then be tried first every time).
      const message = e instanceof Error ? e.message : '';
      const saysMissing = /^transaction.*not found/i.test(message);
      if (!saysMissing && (!(e instanceof RpcError) || e.kind !== 'node-error' || !TX_MISSING.test(message))) throw e;
    }
  }
  return null;
}

/** Whether a signature is old enough that its missing transaction is skipped (recorded) rather than waited for. */
export const pastGrace = (nowMs: number, blockTime: number | null | undefined): boolean => typeof blockTime === 'number' && nowMs / 1000 - blockTime > TX_GRACE_SECONDS;

/** getMultipleAccounts in slices of 50 (a public node now refuses more: "Too many inputs provided; max 50"); null for an account that does not exist. */
export async function accounts(rpc: Read, addresses: readonly string[]): Promise<Map<string, Uint8Array | null>> {
  const out = new Map<string, Uint8Array | null>();
  for (let i = 0; i < addresses.length; i += 50) {
    const slice = addresses.slice(i, i + 50);
    const r = (await rpc('getMultipleAccounts', [slice, { encoding: 'base64', commitment: 'finalized' }])) as { value?: ({ data: [string, string] } | null)[] };
    if (!Array.isArray(r?.value)) throw new RpcError('malformed getMultipleAccounts answer', 'node-error');
    slice.forEach((a, k) => out.set(a, r.value![k] ? fromBase64(r.value![k]!.data[0]) : null));
  }
  return out;
}

const cursorKey = (spec: SolanaAdapterSpec): string => spec.id;
const poolCursorKey = (spec: SolanaAdapterSpec, pool: string): string => `${spec.id}|${pool}`;

export async function runSolanaAdapter(d: SolDeps): Promise<RunReport> {
  const t0 = d.now();
  const report: RunReport = { adapterId: d.spec.id, ok: true, skipped: null, head: null, safeHead: null, fromBlock: null, toBlock: null, lagBlocks: null, creations: 0, poolsNew: 0, tokensNew: 0, swapsSeen: 0, tradesNew: 0, skippedLogs: 0, reorg: null, error: null, durationMs: 0 };
  let truncated = 0;
  let unavailable = 0;
  const skippedTx: SkippedTx[] = [];
  // One small read of this adapter's own health row (it holds when waiting pools were last re-read); recordHealth reuses it.
  let prevHealth: AdapterHealth | null = null;
  let maintainedAt: number | null = null;
  const finish = async (): Promise<RunReport> => {
    report.durationMs = d.now() - t0;
    await recordHealth(d, report, truncated, unavailable, skippedTx, prevHealth, maintainedAt).catch(() => undefined);
    return report;
  };
  if ((await d.store.disabledAdapters()).has(d.spec.id)) {
    report.skipped = 'disabled';
    return finish();
  }
  const deadline = t0 + (d.budgetMs ?? 40_000);
  try {
    prevHealth = await d.store.getHealth(d.spec.id);
    maintainedAt = prevHealth?.stats?.maintainedAt ?? null;
    const slot = Number(await d.rpc('getSlot', [{ commitment: 'finalized' }]));
    if (!Number.isSafeInteger(slot)) throw new RpcError('malformed slot', 'node-error');
    report.head = slot;
    report.safeHead = slot;

    // ---- discovery
    const cp = await d.store.getCheckpoint(cursorKey(d.spec));
    let known: Record<string, string> = {};
    try {
      const parsed = cp ? (JSON.parse(cp.blockHash) as unknown) : null;
      if (parsed && typeof parsed === 'object') known = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === 'string' && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(v as string))) as Record<string, string>;
    } catch {
      known = {};
    }
    const next: Record<string, string> = { ...known };
    const floor = Math.floor(d.now() / 1000) - d.chain.lookback;
    const fresh = new Map<string, { time: number; anchor: string }>();
    const newestSeen = new Map<string, string>();
    for (const anchor of d.spec.anchors) {
      let before: string | undefined;
      let reached = false;
      for (let page = 0; page < (d.sigPages ?? 3); page++) {
        const params: Record<string, unknown> = { limit: d.sigPage ?? 40, commitment: 'finalized' };
        if (known[anchor]) params.until = known[anchor];
        if (before) params.before = before;
        const sigs = await signaturesFor(d.rpc, anchor, params);
        if (!Array.isArray(sigs)) throw new RpcError('malformed signatures', 'node-error');
        if (sigs.length > 0 && !newestSeen.has(anchor)) newestSeen.set(anchor, sigs[0]!.signature);
        for (const s of sigs) {
          if (s.err !== null && s.err !== undefined) continue;
          if (!known[anchor] && typeof s.blockTime === 'number' && s.blockTime < floor) continue;
          fresh.set(s.signature, { time: s.blockTime ?? 0, anchor });
        }
        if (sigs.length < (d.sigPage ?? 40)) {
          reached = true;
          break;
        }
        before = sigs[sigs.length - 1]!.signature;
        // A first run only wants the lookback window: stop paging once the page is older than it.
        if (!known[anchor] && (sigs[sigs.length - 1]!.blockTime ?? Number.MAX_SAFE_INTEGER) < floor) {
          reached = true;
          break;
        }
      }
      if (!reached) truncated++;
    }
    // Oldest first, capped. An anchor's cursor then moves to the newest signature that was actually read, so whatever the cap left
    // out is simply the next run's work (nothing is skipped, and re-reading what was done is harmless).
    const ordered = [...fresh].sort((x, y) => x[1].time - y[1].time);
    const maxTx = d.maxCreationTx ?? 30;
    const chosen = ordered.slice(0, maxTx);
    const chosenSet = new Set(chosen.map(([sig]) => sig));
    for (const anchor of d.spec.anchors) {
      const mine = ordered.filter(([, v]) => v.anchor === anchor);
      if (mine.length === 0) {
        const n = newestSeen.get(anchor);
        if (n) next[anchor] = n;
      } else if (mine.every(([sig]) => chosenSet.has(sig))) next[anchor] = newestSeen.get(anchor) ?? mine[mine.length - 1]![0];
      else {
        const done = mine.filter(([sig]) => chosenSet.has(sig));
        if (done.length > 0) next[anchor] = done[done.length - 1]![0];
      }
    }
    const created: { pool: CreatedPool; slot: number }[] = [];
    const held = new Set<string>();
    for (let i = 0; i < chosen.length; i += 4) {
      const txs = await Promise.all(chosen.slice(i, i + 4).map(async ([sig]) => ({ sig, tx: await readTx(d.rpc, sig) })));
      for (const { sig, tx } of txs) {
        if (tx === null) {
          // A young signature is waited for: its anchor's cursor stays put below. An old one is skipped and recorded.
          const meta = fresh.get(sig)!;
          if (pastGrace(d.now(), meta.time)) skippedTx.push({ signature: sig, pool: null });
          else {
            unavailable++;
            held.add(meta.anchor);
          }
          continue;
        }
        const found = d.spec.family === 'pump' ? pumpswapPoolsCreatedIn(tx as never, sig) : d.spec.venue === 'Raydium AMM v4' ? ammV4PoolsCreatedIn(tx as never, sig) : poolsCreatedIn(tx as never, sig);
        for (const p of found) if (p.venue === d.spec.venue) created.push({ pool: p, slot: tx.slot ?? slot });
      }
    }
    // An anchor with a creation transaction still being waited for does not move: it is read again next run (registering twice adds nothing).
    for (const a of held) {
      if (known[a]) next[a] = known[a]!;
      else delete next[a];
    }
    report.creations = created.length;
    const tokenCache = new Map<string, TokenFacts | null>();
    for (const c of created) {
      if (d.now() > deadline) break;
      const r = await registerPool(d, c.pool, c.slot, tokenCache, report);
      void r;
    }

    // ---- swaps of followed pools
    const followed = await followedPools(d);
    const touched = new Set<string>();
    const byAge = await staleness(d, followed);
    const stale = d.gate ? await d.gate.select(d.rpc, byAge, d.now(), d.commitment ?? 'finalized') : byAge;
    for (const pool of stale) {
      if (d.now() > deadline) break;
      const got = await followPool(d, pool, report);
      d.gate?.settle(pool.key, got.unavailable === 0, d.now());
      truncated += got.truncated ? 1 : 0;
      unavailable += got.unavailable;
      skippedTx.push(...got.skipped);
      if (got.stored > 0 || got.read) touched.add(pool.key);
    }
    const toRefresh = new Map<string, MiPool>();
    for (const p of followed) if (touched.has(p.key)) toRefresh.set(p.key, p);
    // Pools that can change without a swap: the newest waiting ones.
    // (not on every run: at most once per MAINTAIN_EVERY_MS, as for the EVM engine)
    if (maintainedAt === null || d.now() - maintainedAt >= MAINTAIN_EVERY_MS) {
      for (const p of await d.store.poolsOfAdapter(d.spec.id, ['validating', 'awaiting_liquidity'], 30, 'newest')) toRefresh.set(p.key, p);
      maintainedAt = d.now();
    }
    for (const p of toRefresh.values()) await refreshPool(d, p, tokenCache);

    // The creation cursor moves last, and only past what was fully read.
    await d.store.setCheckpoint({ adapterId: cursorKey(d.spec), block: slot, blockHash: JSON.stringify(next), updatedAt: d.now() });
    report.toBlock = slot;
    report.lagBlocks = 0;
  } catch (e) {
    report.ok = false;
    // Where the failure came from (the first two code lines of its stack), so a failure that repeats can be traced from the log alone.
    const where = e instanceof Error ? stackOrigin(e) : '';
    report.error = `${e instanceof Error ? e.message : 'the run failed'}${where ? ` [${where}]` : ''}`.slice(0, 450);
  }
  return finish();
}

export interface TokenFacts {
  decimals: number;
  symbol: string;
  name: string;
}

async function tokenFactsFor(d: SolDeps, mints: readonly string[], cache: Map<string, TokenFacts | null>): Promise<void> {
  const need = mints.filter((m) => !cache.has(m));
  if (need.length === 0) return;
  const meta = need.map((m) => metadataAddress(m));
  const got = await accounts(d.rpc, [...need, ...meta.filter((x): x is string => x !== null)]);
  need.forEach((m, i) => {
    const mint = got.get(m) ? parseMint(got.get(m)!) : null;
    if (!mint) return void cache.set(m, null);
    const md = meta[i] ? got.get(meta[i]!) : null;
    // Metaplex metadata account first; otherwise the name Token-2022 keeps inside the mint itself.
    const parsed = (md ? parseMetadata(md) : null) ?? parseToken2022Metadata(got.get(m)!);
    // A metadata account names its own mint; one that names another is ignored.
    const ok = parsed && parsed.mint === m ? parsed : null;
    cache.set(m, { decimals: mint.decimals, symbol: cleanText(ok?.symbol ?? '', 20), name: cleanText(ok?.name ?? '', 60) });
  });
}

export async function registerPool(d: SolDeps, c: CreatedPool, slot: number, cache: Map<string, TokenFacts | null>, report: RunReport): Promise<void> {
  const key = poolKeyOf('solana', c.pool);
  if ((await d.store.getPools([key])).has(key)) return;
  if (![c.pool, c.mintA, c.mintB, c.vaultA, c.vaultB].every(isSolanaAddress) || c.mintA === c.mintB) return;
  const quotes = d.chain.quoteTokens;
  const qA = quotes.find((q) => q.address === c.mintA);
  const qB = quotes.find((q) => q.address === c.mintB);
  let quoteIsB: boolean;
  if (qA && qB) quoteIsB = qB.role === 'usd' || qA.role !== 'usd';
  else quoteIsB = !qA;
  const [base, quote, baseVault, quoteVault] = quoteIsB ? [c.mintA, c.mintB, c.vaultA, c.vaultB] : [c.mintB, c.mintA, c.vaultB, c.vaultA];
  await tokenFactsFor(d, [base, quote], cache);
  const bf = cache.get(base) ?? null;
  const qf = cache.get(quote) ?? null;
  const readable = bf !== null && qf !== null;
  const now = d.now();
  const pool: MiPool = {
    key, chain: 'solana', address: c.pool, adapterId: d.spec.id, dex: d.spec.family, kind: d.spec.kind, feeTier: null, base, quote,
    baseDecimals: bf?.decimals ?? 0, quoteDecimals: qf?.decimals ?? 0, baseIsToken0: true, baseVault, quoteVault, tickSpacing: null, hooks: null, historyBlock: null, historyDone: c.signature !== 'tracked',
    createdBlock: slot, createdTx: c.signature, createdAt: c.blockTime * 1000, state: 'discovered', stateReason: 'creation seen', stateAt: now,
    reserveBase: null, reserveQuote: null, reserveBlock: null, firstTradeAt: null, lastTradeAt: null, paused: false, stats: null,
  };
  if (readable) {
    for (const [addr, f] of [[base, bf], [quote, qf]] as const) {
      const t: MiToken = { key: tokenKeyOf('solana', addr), chain: 'solana', address: addr, symbol: f.symbol, name: f.name, decimals: f.decimals, firstSeenAt: now, firstTradeAt: null, launchboxKey: null };
      if (await d.store.upsertToken(t)) report.tokensNew++;
    }
    if (d.launch) for (const [addr, lb] of await d.launch.find('solana', [base, quote])) await d.store.setTokenLaunchbox(tokenKeyOf('solana', addr), lb);
  }
  const recognised = Boolean(qA || qB);
  const reserves = readable && recognised ? await readReserves(d, pool) : null;
  if (reserves) Object.assign(pool, { reserveBase: reserves.base.toString(), reserveQuote: reserves.quote.toString() });
  const ev = evaluate('discovered', await factsOf(d, pool, readable, recognised, reserves), d.rules, now);
  pool.state = ev.state;
  pool.stateReason = ev.reason;
  if (await d.store.insertPool(pool)) report.poolsNew++;
}

async function readReserves(d: SolDeps, pool: MiPool): Promise<{ base: bigint; quote: bigint } | null> {
  const got = await accounts(d.rpc, [pool.baseVault!, pool.quoteVault!]);
  const b = got.get(pool.baseVault!) ? tokenAmount(got.get(pool.baseVault!)!) : null;
  const q = got.get(pool.quoteVault!) ? tokenAmount(got.get(pool.quoteVault!)!) : null;
  return b !== null && q !== null ? { base: b, quote: q } : null;
}

export async function quoteUsdOf(d: SolDeps, pool: MiPool): Promise<number | null> {
  const q = d.chain.quoteTokens.find((x) => x.address === pool.quote);
  if (!q) return null;
  return q.role === 'usd' ? 1 : d.nativeUsd ? await d.nativeUsd() : null;
}

export async function factsOf(d: SolDeps, pool: MiPool, readable: boolean, recognised: boolean, reserves: { base: bigint; quote: bigint } | null) {
  const usd = await quoteUsdOf(d, pool);
  return {
    tokensReadable: readable,
    quoteRecognised: recognised,
    reserveBase: reserves ? reserves.base : null,
    reserveQuote: reserves ? reserves.quote : null,
    liquidityUsd: reserves && usd !== null ? (Number(reserves.quote) / 10 ** pool.quoteDecimals) * 2 * usd : null,
    // A pool found by discovery or opened on request has no known creation time (0): it is judged from when the index first saw it.
    createdAt: pool.createdAt > 0 ? pool.createdAt : pool.stateAt,
    firstSeenAt: pool.stateAt,
    lastTradeAt: pool.lastTradeAt,
    paused: pool.paused,
  };
}

async function followedPools(d: SolDeps): Promise<MiPool[]> {
  const a = await d.store.poolsOfAdapter(d.spec.id, FOLLOWED_STATES, d.followNewest ?? 40, 'newest');
  const b = await d.store.poolsOfAdapter(d.spec.id, FOLLOWED_STATES, d.followRecent ?? 40, 'recent-trade');
  const c = await d.store.poolsOfAdapter(d.spec.id, FOLLOWED_STATES, d.followDeep ?? 60, 'liquidity');
  return [...new Map([...a, ...b, ...c].map((p) => [p.key, p])).values()];
}

/** Followed pools, the one read longest ago first, so a run that runs out of time moves on to the others next time. */
async function staleness(d: SolDeps, pools: readonly MiPool[]): Promise<MiPool[]> {
  const ages = await Promise.all(pools.map(async (p) => ({ p, at: (await d.store.getCheckpoint(poolCursorKey(d.spec, p.address)))?.updatedAt ?? 0 })));
  return ages.sort((x, y) => x.at - y.at).map((x) => x.p);
}

interface Followed {
  stored: number;
  read: boolean;
  truncated: boolean;
  unavailable: number;
  skipped: SkippedTx[];
  oldest?: string | null;
  exhausted?: boolean;
}

/** Trades from a list of signatures that touched a pool's quote token account: each transaction is read and decoded from the pool's balance changes. */
export async function tradesFromSignatures(d: SolDeps, pool: MiPool, sigs: readonly SigInfo[], report: RunReport): Promise<{ trades: MiTrade[]; unavailable: number; skipped: SkippedTx[] }> {
  const tracked: TrackedPool = { chain: 'solana', pool: pool.address, venue: d.spec.family, baseMint: pool.base, quoteMint: pool.quote, baseDecimals: pool.baseDecimals, quoteDecimals: pool.quoteDecimals, baseVault: pool.baseVault!, quoteVault: pool.quoteVault! };
  const trades: MiTrade[] = [];
  let unavailable = 0;
  const skipped: SkippedTx[] = [];
  const wanted = sigs.filter((s) => s.err === null || s.err === undefined);
  for (let i = 0; i < wanted.length; i += 4) {
    let txs: { s: SigInfo; tx: TxJson | null }[];
    try {
      txs = await Promise.all(wanted.slice(i, i + 4).map(async (s) => ({ s, tx: await readTx(d.rpc, s.signature, d.commitment) })));
    } catch (e) {
      // The node refused partway (a busy pool such as SOL/USDC on Orca makes ~75 transactions a minute, and a rate limit always comes):
      // keep the trades already read, which are the newest, instead of losing them all. The cursor stays, so the rest is read next pass.
      // A refusal before anything was read is still a failure, as before.
      if (i === 0) throw e;
      unavailable += wanted.length - i;
      break;
    }
    for (const { s, tx } of txs) {
      if (tx === null) {
        // Waited for while young (the pool's cursor stays); skipped and recorded once past the grace period.
        if (pastGrace(d.now(), s.blockTime)) skipped.push({ signature: s.signature, pool: pool.address });
        else unavailable++;
        continue;
      }
      const rec = decodeSolanaSwap(tx, s.signature, tracked);
      report.swapsSeen += rec ? 1 : 0;
      if (!rec) continue;
      const base = parseRaw(rec.baseAmount);
      const quote = parseRaw(rec.quoteAmount);
      const price = base !== null && quote !== null ? priceString(base, pool.baseDecimals, quote, pool.quoteDecimals) : null;
      if (price === null) continue;
      const first = tx.transaction?.message?.accountKeys?.[0];
      const maker = typeof first === 'string' ? first : (first?.pubkey ?? '');
      trades.push({ chain: 'solana', pool: pool.address, id: rec.id, block: tx.slot ?? rec.seq, blockHash: '', time: rec.time, side: rec.side, baseAmount: rec.baseAmount, quoteAmount: rec.quoteAmount, price, maker });
    }
  }
  return { trades, unavailable, skipped };
}

export async function followPool(d: SolDeps, pool: MiPool, report: RunReport): Promise<Followed> {
  const cp = await d.store.getCheckpoint(poolCursorKey(d.spec, pool.address));
  const until = cp?.blockHash && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(cp.blockHash) ? cp.blockHash : undefined;
  const limit = d.swapSigs ?? 50;
  const params: Record<string, unknown> = { limit, commitment: d.commitment ?? 'finalized' };
  if (until) params.until = until;
  const sigs = await signaturesFor(d.rpc, pool.quoteVault!, params);
  if (!Array.isArray(sigs)) throw new RpcError('malformed signatures', 'node-error');
  // A busy pool can make more than a page of transactions between two reads. Read on back to where the last read stopped (a few pages at
  // most), so its swaps in between are kept instead of skipped.
  for (let page = 1; until && sigs.length >= limit * page && page < (d.followPages ?? 6); page++) {
    const more = await signaturesFor(d.rpc, pool.quoteVault!, { ...params, before: sigs[sigs.length - 1]!.signature });
    if (!Array.isArray(more) || more.length === 0) break;
    sigs.push(...more);
  }
  const { trades, unavailable, skipped } = await tradesFromSignatures(d, pool, sigs, report);
  const stored = await d.store.putTrades(d.spec.id, trades);
  report.tradesNew += stored;
  // The pool's cursor moves only after its trades were written. A pool with a failed fetch keeps the old cursor so it is read again.
  if (sigs.length > 0 && unavailable === 0) await d.store.setCheckpoint({ adapterId: poolCursorKey(d.spec, pool.address), block: sigs[0]!.slot ?? 0, blockHash: sigs[0]!.signature, updatedAt: d.now() });
  else await d.store.setCheckpoint({ adapterId: poolCursorKey(d.spec, pool.address), block: cp?.block ?? 0, blockHash: cp?.blockHash ?? '', updatedAt: d.now() });
  // `oldest` and `exhausted` say how far back this read reached: a first read that returned fewer signatures than asked for has the pool's whole history.
  return { stored, read: sigs.length > 0, truncated: sigs.length >= limit * (d.followPages ?? 6) && until !== undefined, unavailable, skipped, oldest: sigs.length ? sigs[sigs.length - 1]!.signature : null, exhausted: until === undefined && sigs.length < limit && unavailable === 0 };
}

export async function refreshPool(d: SolDeps, pool: MiPool, cache: Map<string, TokenFacts | null>): Promise<void> {
  const now = d.now();
  const stored = (await d.store.getPools([pool.key])).get(pool.key) ?? pool;
  const since = Math.floor(now / 1000) - 86_400;
  const [recent, prior] = await Promise.all([d.store.windowTrades('solana', stored.address, since, RECENT_TRADE_LIMIT), d.store.lastTradeBefore('solana', stored.address, since)]);
  const last = recent.length ? recent[recent.length - 1]!.time * 1000 : stored.lastTradeAt;
  const first = recent.length ? Math.min(stored.firstTradeAt ?? Infinity, recent[0]!.time * 1000) : stored.firstTradeAt;
  const live: MiPool = { ...stored, firstTradeAt: first, lastTradeAt: last };
  await tokenFactsFor(d, [live.base, live.quote], cache);
  const readable = (cache.get(live.base) ?? null) !== null && (cache.get(live.quote) ?? null) !== null;
  const recognised = d.chain.quoteTokens.some((q) => q.address === live.base || q.address === live.quote);
  const reserves = readable && recognised ? await readReserves(d, live) : null;
  const ev = evaluate(live.state, await factsOf(d, live, readable, recognised, reserves), d.rules, now);
  const quoteUsd = await quoteUsdOf(d, live);
  const stats = computeStats(live, recent, prior, now, { quoteUsd }, reserves ? reserves.quote : parseRaw(live.reserveQuote));
  const patch: Partial<MiPool> = { firstTradeAt: first, lastTradeAt: last, stats, ...(reserves ? { reserveBase: reserves.base.toString(), reserveQuote: reserves.quote.toString() } : {}) };
  if (ev.state !== stored.state) Object.assign(patch, { state: ev.state, stateReason: ev.reason, stateAt: now });
  await d.store.updatePool(live.key, patch);
  if (first !== null && first !== stored.firstTradeAt) await d.store.setTokenFirstTrade(tokenKeyOf('solana', live.base), first);
}

/** A run report with nothing counted yet, for work that reads pools outside a full adapter run. */
export const emptyReport = (id: string): RunReport => ({ adapterId: id, ok: true, skipped: null, head: null, safeHead: null, fromBlock: null, toBlock: null, lagBlocks: null, creations: 0, poolsNew: 0, tokensNew: 0, swapsSeen: 0, tradesNew: 0, skippedLogs: 0, reorg: null, error: null, durationMs: 0 });

/**
 * Keeps the pools people are watching right now current: reads each one's newest swaps (the one read longest ago first, within `budgetMs`)
 * and recomputes the statistics of those that traded, which is what the live stream then pushes to the pages. A pool that has not
 * traded for 24 hours, or is not active, is left to the normal rotation: no list ranked by trading shows it, so nobody is waiting on it.
 * `maxPools` bounds the node calls per pass (one signature read per pool, plus one read per new transaction).
 * How often a pool is read depends on how lively it is: one that traded in the last 5 minutes every `fastMs`, one that traded in the last hour
 * every 5 times that, the rest every 15 times that (and at least 15 seconds). So the node calls go where the trades are. `lastPolled` (pool key to
 * the time it was last read) is kept by the caller between passes; without it every pool is due.
 */
export function pollIntervalMs(lastTradeAt: number | null, now: number, fastMs: number): number {
  const age = lastTradeAt === null ? Infinity : now - lastTradeAt;
  if (age <= 300_000) return fastMs;
  if (age <= 3_600_000) return fastMs * 5;
  return Math.max(15_000, fastMs * 15);
}

export async function followWatchedPools(d: SolDeps, pools: readonly MiPool[], o: { budgetMs: number; maxPools: number; fastMs?: number; lastPolled?: Map<string, number> }): Promise<{ eligible: number; polled: number; traded: number; unavailable: number }> {
  const deadline = d.now() + o.budgetMs;
  // Any active pool someone has on screen, however old its last stored trade: a pool that fell behind for a day (SOL/USDC on Orca, 8 Dec)
  // must be readable again when it is looked at, not left out for good because it is behind.
  const eligible = pools.filter((p) => p.state === 'active' && !p.paused && p.quoteVault);
  // A pool with no stored trade yet (a big pool the seed registered, say) is followed too: otherwise it never gets its first trade.
  const fastMs = o.fastMs ?? 2_000;
  const due = o.lastPolled ? eligible.filter((p) => d.now() - (o.lastPolled!.get(p.key) ?? 0) >= pollIntervalMs(p.lastTradeAt, d.now(), fastMs)) : eligible;
  const dueOrdered = await staleness(d, due);
  const order = (d.gate ? await d.gate.select(d.rpc, dueOrdered, d.now(), d.commitment ?? 'finalized') : dueOrdered).slice(0, o.maxPools);
  const cache = new Map<string, TokenFacts | null>();
  const report = emptyReport(d.spec.id);
  let polled = 0;
  let traded = 0;
  let unavailable = 0;
  for (const pool of order) {
    if (d.now() > deadline) break;
    const got = await followPool(d, pool, report);
    d.gate?.settle(pool.key, got.unavailable === 0, d.now());
    o.lastPolled?.set(pool.key, d.now());
    polled++;
    unavailable += got.unavailable;
    if (got.stored > 0) {
      traded++;
      await refreshPool(d, pool, cache);
    }
  }
  return { eligible: eligible.length, polled, traded, unavailable };
}

/**
 * From one page of signatures (newest first), the ones that give each minute its candle: per minute, the newest and the oldest successful
 * transaction (the minute's close and open), and evenly spaced ones between them up to `perMinute`. Pure.
 */
export function minuteSample(sigs: readonly SigInfo[], perMinute = 3): SigInfo[] {
  const byMinute = new Map<number, SigInfo[]>();
  for (const s of sigs) {
    if (s.err !== null && s.err !== undefined) continue;
    if (s.blockTime == null) continue;
    const m = Math.floor(s.blockTime / 60);
    const list = byMinute.get(m);
    if (list) list.push(s);
    else byMinute.set(m, [s]);
  }
  const out: SigInfo[] = [];
  const n = Math.max(2, perMinute);
  for (const list of byMinute.values()) {
    if (list.length <= n) {
      out.push(...list);
      continue;
    }
    const picked = new Set<number>();
    for (let k = 0; k < n; k++) picked.add(Math.round((k * (list.length - 1)) / (n - 1)));
    for (const i of [...picked].sort((a, b) => a - b)) out.push(list[i]!);
  }
  return out;
}

/** At most `max` of `list`, evenly spaced and keeping the first and last (newest and oldest). Pure. */
export function spread<T>(list: readonly T[], max: number): T[] {
  if (list.length <= max) return [...list];
  if (max < 2) return list.slice(0, Math.max(max, 0));
  const out: T[] = [];
  for (let k = 0; k < max; k++) out.push(list[Math.round((k * (list.length - 1)) / (max - 1))]!);
  return out;
}

/**
 * The quick first pass over a watched pool's past: pages of up to 1,000 signatures (one cheap request each) going back `hours`, reading
 * only a few transactions per minute (see minuteSample). A busy new pool with tens of thousands of trades gets a candle for every minute
 * it traded within a few passes, instead of the hours the full walk (deepenWatchedHistory) needs; that walk still fills in every trade
 * afterwards. Only real trades are stored, so nothing shown is invented: until the full walk is done, a minute's high and low may miss a
 * wick, and volume counts only the trades read. Pools are taken in the order given (the caller puts the ones on screen first).
 */
export async function sketchWatchedHistory(d: SolDeps, pools: readonly MiPool[], o: { budgetMs: number; hours?: number; pageSize?: number; maxPools?: number; perMinute?: number; maxReads?: number }): Promise<{ pools: number; pages: number; trades: number; completed: number }> {
  const deadline = d.now() + o.budgetMs;
  const floorSec = Math.floor(d.now() / 1000) - (o.hours ?? 24) * 3600;
  const limit = o.pageSize ?? 1000;
  const report = emptyReport(d.spec.id);
  const out = { pools: 0, pages: 0, trades: 0, completed: 0 };
  let taken = 0;
  for (const pool of pools) {
    if (taken >= (o.maxPools ?? 1) || d.now() > deadline) break;
    if (pool.state !== 'active' || pool.paused || !pool.quoteVault) continue;
    const key = `${d.spec.id}|sketch|${pool.address}`;
    let cp = await d.store.getCheckpoint(key);
    if (cp?.block === -1) continue;
    taken++;
    out.pools++;
    while (d.now() <= deadline) {
      const before = cp?.blockHash && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(cp.blockHash) ? cp.blockHash : undefined;
      const params: Record<string, unknown> = { limit, commitment: 'finalized' };
      if (before) params.before = before;
      const sigs = await signaturesFor(d.rpc, pool.quoteVault!, params);
      if (!Array.isArray(sigs)) break;
      out.pages++;
      const { trades, unavailable } = await tradesFromSignatures(d, pool, spread(minuteSample(sigs.filter((s) => s.blockTime == null || s.blockTime > floorSec), o.perMinute), o.maxReads ?? 40), report);
      if (trades.length > 0) out.trades += await d.store.putTrades(d.spec.id, trades);
      // A page the node refused partway is read again next time (the checkpoint stays).
      if (unavailable > 0) break;
      const oldest = sigs[sigs.length - 1];
      const done = sigs.length < limit || (oldest?.blockTime != null && oldest.blockTime <= floorSec);
      cp = { adapterId: key, block: done ? -1 : (oldest?.slot ?? 0), blockHash: oldest?.signature ?? cp?.blockHash ?? '', updatedAt: d.now() };
      await d.store.setCheckpoint(cp);
      if (trades.length > 0) await refreshPool(d, pool, new Map());
      if (done) {
        out.completed++;
        break;
      }
    }
  }
  return out;
}

/**
 * Loads a watched pool's past trades, one page of signatures at a time, backwards from where the last page stopped, until the pool's
 * trades reach `hours` back (or its whole history is read). Gentle on free nodes: a bounded number of pages per call, and the place
 * reached is kept in a checkpoint so the next call carries on. Trades are stored idempotently, so repeating a page is harmless.
 */
let historyTurn = 0;

export async function deepenWatchedHistory(d: SolDeps, pools: readonly MiPool[], o: { budgetMs: number; hours?: number; pageSize?: number; maxPools?: number }): Promise<{ pools: number; pages: number; trades: number; completed: number }> {
  const deadline = d.now() + o.budgetMs;
  const floorSec = Math.floor(d.now() / 1000) - (o.hours ?? 24) * 3600;
  const limit = o.pageSize ?? 100;
  const report = emptyReport(d.spec.id);
  const out = { pools: 0, pages: 0, trades: 0, completed: 0 };
  // A pool's own checkpoint says how far this has read and whether it is finished (block -1). The pool's `historyDone` is not used: a pool
  // found at its creation is marked done there, though the index may have kept none of its trades from before it was on screen.
  const todo: { pool: MiPool; cp: Awaited<ReturnType<typeof d.store.getCheckpoint>> }[] = [];
  // Starts at a different pool each pass, so two pools with days of history (busy SOL / USDC) do not keep every other pool waiting.
  const start = pools.length > 0 ? (historyTurn++ % pools.length) : 0;
  for (const p of [...pools.slice(start), ...pools.slice(0, start)]) {
    if (todo.length >= (o.maxPools ?? 2)) break;
    if (p.state !== 'active' || p.paused || !p.quoteVault) continue;
    const cp = await d.store.getCheckpoint(`${d.spec.id}|hist|${p.address}`);
    if (cp?.block !== -1) todo.push({ pool: p, cp });
  }
  for (const { pool, cp } of todo) {
    if (d.now() > deadline) break;
    out.pools++;
    const key = `${d.spec.id}|hist|${pool.address}`;
    const before = cp?.blockHash && /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(cp.blockHash) ? cp.blockHash : undefined;
    const params: Record<string, unknown> = { limit, commitment: 'finalized' };
    if (before) params.before = before;
    const sigs = await signaturesFor(d.rpc, pool.quoteVault!, params);
    if (!Array.isArray(sigs)) continue;
    out.pages++;
    const { trades, unavailable } = await tradesFromSignatures(d, pool, sigs, report);
    out.trades += await d.store.putTrades(d.spec.id, trades);
    // A page with a transaction the node could not give is read again next time (the checkpoint stays).
    if (unavailable > 0) continue;
    const oldest = sigs[sigs.length - 1];
    const reachedFloor = oldest?.blockTime != null && oldest.blockTime <= floorSec;
    const done = sigs.length < limit || reachedFloor;
    if (oldest || done) await d.store.setCheckpoint({ adapterId: key, block: done ? -1 : (oldest?.slot ?? 0), blockHash: oldest?.signature ?? cp?.blockHash ?? '', updatedAt: d.now() });
    if (done) out.completed++;
    if (trades.length > 0) await refreshPool(d, pool, new Map());
  }
  return out;
}

async function recordHealth(d: SolDeps, r: RunReport, truncated: number, unavailable: number, skippedTx: readonly SkippedTx[] = [], prev: AdapterHealth | null = null, maintainedAt: number | null = null): Promise<void> {
  const cp = await d.store.getCheckpoint(cursorKey(d.spec));
  const now = d.now();
  // The note of what was skipped: the newest signatures, kept in the store (not in the public status), so a missing trade can be re-read by hand.
  if (skippedTx.length > 0) await d.store.setCheckpoint({ adapterId: `${d.spec.id}|skipped-tx`, block: skippedTx.length, blockHash: JSON.stringify(skippedTx.slice(-20)), updatedAt: now });
  await d.store.putHealth({
    adapterId: d.spec.id,
    chain: 'solana',
    head: r.head,
    safeHead: r.safeHead,
    checkpoint: cp?.block ?? null,
    lagBlocks: r.safeHead !== null && cp ? Math.max(0, r.safeHead - cp.block) : null,
    lastRunAt: now,
    lastSuccessAt: r.ok ? now : (prev?.lastSuccessAt ?? null),
    lastError: r.ok ? null : r.error,
    consecutiveFailures: r.ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1,
    stats: { creations: r.creations, poolsNew: r.poolsNew, tokensNew: r.tokensNew, swapsSeen: r.swapsSeen, tradesNew: r.tradesNew, truncated, unavailable, skippedTx: skippedTx.length, durationMs: r.durationMs, ...(maintainedAt !== null ? { maintainedAt } : {}) },
  });
}

/** SOL's dollar price from Orca's SOL/USDC whirlpool, read from the chain. Null when it cannot be read or is not that pool. */
export const ORCA_SOL_USDC_WHIRLPOOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
export function solUsdReader(rpc: Read, now: () => number, ttlMs = 60_000): () => Promise<number | null> {
  let cached: { at: number; value: number | null } | null = null;
  return async () => {
    if (cached && now() - cached.at < ttlMs) return cached.value;
    let value: number | null;
    try {
      const got = await accounts(rpc, [ORCA_SOL_USDC_WHIRLPOOL]);
      const w = got.get(ORCA_SOL_USDC_WHIRLPOOL) ? parseWhirlpool(got.get(ORCA_SOL_USDC_WHIRLPOOL)!) : null;
      // Only this exact pair is trusted: WSOL as token A and USDC as token B, 9 and 6 decimals.
      const p = w && w.mintA === 'So11111111111111111111111111111111111111112' && w.mintB === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' ? whirlpoolPriceScaled(w.sqrtPrice, 9, 6, PRICE_SCALE) : null;
      value = p === null ? null : Number(scaledToString(p));
    } catch {
      value = cached?.value ?? null;
    }
    cached = { at: now(), value };
    return value;
  };
}
