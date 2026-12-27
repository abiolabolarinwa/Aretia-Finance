/**
 * Aretia's own Solana swap provider. Pools are read from the venues' programs, the transaction is built by Aretia,
 * and it is run through the real programs on the RPC before the user is asked to sign. No aggregator is involved.
 *
 * Route shapes, all executed as ONE transaction (so each is atomic):
 *  - direct: one swap through one pool;
 *  - two hops: through a hub token (wrapped SOL, USDC, USDT), two swaps back to back;
 *  - split: the same swap divided between two pools of the same pair, when that pays measurably more.
 *
 * Pricing: venues with exact local maths (Raydium CPMM) are priced locally; the others (Orca, Meteora DAMM v2)
 * are priced by the program itself, by simulating the swap from the user's own account. A swap request always
 * carries that account, so the simulation runs from the account that would really sign.
 */
import type * as Web3 from '@solana/web3.js';
import { ataAddress, createAtaIdempotentInstruction, solTransferInstruction, TOKEN_PROGRAM_ID, transferCheckedInstruction } from '../../scripts/walletTools.js';
import { DEFAULT_FEE_CONFIG, FEE_PERCENT, planAretiaFee, planSellFee } from '../core/fee.js';
import { normalizeTokenRef } from '../core/token.js';
import { SwingsError, type AretiaFeeConfig, type DexProvider, type PreparedSwap, type Quote, type SwapRequest, type TokenRef } from '../core/types.js';
import type { ProviderHealth } from '../engine/health.js';
import type { AretiaDexRegistry } from '../engine/registry.js';
import type { LiquidityPool } from '../engine/types.js';
import { buildRouteTransaction, WSOL_MINT, type BuiltRoute, type RouteBuildOptions, type RouteStep } from './builder.js';
import { checkTip, DEFAULT_TIP_LAMPORTS, pickTipAccount } from './jito.js';
import type { SolRpc } from './raydiumCpmm.js';
import { shouldSponsor, SOL_OUT, sponsorTransaction, type SponsorTerms } from './sponsor.js';
import { simulateSolanaSwap, type SolanaSimResult } from './simulate.js';
import { createSolanaVenues, type SolanaVenue } from './venues.js';
import { AretiaCurveAdapter } from './aretiaCurve.js';
import { curveProgramFor } from '../../scripts/walletCurveCore.js';

export const SOLANA_QUOTE_TTL_MS = 12_000;
/** SOL a swap may use beyond the amount: fees, priority fee and rent for several new accounts. */
const OVERHEAD_LAMPORTS = 8_000_000n;
/** The least priority price used when the network shows paid fees: 10,000 micro-lamports per unit (2,000 lamports on 200k units). */
const MIN_PRIORITY_MICRO_LAMPORTS = 10_000;
/** Intermediate tokens a route may pass through. */
export const SOLANA_HUBS = [WSOL_MINT, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'] as const;
/** The second hop sells slightly less than the first is expected to deliver, so normal movement cannot starve it. */
const HOP_BUFFER_BPS = 10n;
/** A split is only considered when the best single pool loses at least this much to the trade's own size. */
const SPLIT_IMPACT_BPS = 30;
/** A split must beat the best single route by at least this much to be worth its extra instructions. */
const SPLIT_MIN_GAIN_BPS = 10n;

export interface DirectSolanaDeps {
  web3: () => Promise<typeof Web3>;
  rpc: SolRpc;
  registry: AretiaDexRegistry;
  health?: ProviderHealth;
  /** Gas-free trading terms (src/swings/solana/sponsor.ts); on the server they are made from its own settings. */
  sponsorTerms?: () => Promise<SponsorTerms | null>;
  /** The Aretia fee policy. Defaults to the shipped neutral one, which is off. */
  fee?: AretiaFeeConfig;
  now?: () => number;
}

/** What the quote keeps about a leg so the transaction can be rebuilt from fresh pool data at signing time. */
interface LegRaw {
  entryId: string;
  poolAddress: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  minOut: bigint;
}

interface SolanaRaw {
  shape: 'direct' | 'two-hop' | 'split';
  legs: LegRaw[];
  nativeIn: boolean;
  nativeOut: boolean;
  reasons: string[];
  /** The Aretia fee carried in the same transaction, when the fee policy is on: a transfer, in the asset being sold, to the fee address. */
  fee?: { amount: bigint; treasury: string; mint: string; native: boolean };
  /** The Aretia fee on a sale, taken from what the sale gives, after the swap (core/fee.ts `planSellFee`). */
  sellFee?: { amount: bigint; treasury: string; mint: string; native: boolean };
}

interface Leg {
  venue: SolanaVenue;
  pool: LiquidityPool;
  tokenIn: TokenRef;
  tokenOut: TokenRef;
  amountIn: bigint;
  minOut: bigint;
}

interface Plan {
  shape: SolanaRaw['shape'];
  legs: Leg[];
  /** Expected output of each leg that ends at the route's output token. */
  legOuts: bigint[];
  amountOut: bigint;
  impactBps: number | null;
  reasons: string[];
}

export interface SolanaSwapPayload {
  /** The unsigned transaction the wallet will be asked to sign. */
  transaction: Web3.VersionedTransaction;
  /** Plain-language list of what the transaction does, in order. */
  steps: string[];
  plannedAt: number;
  /** Present when the user chose protected sending: the signed transaction must go through Jito, not the public path. */
  protectedSubmission?: { tipLamports: number };
}

/**
 * Once a direct pool has priced the trade, two-hop routes through the hubs get this long to beat it. They need two simulations one after
 * the other, so on a slow node they can take many seconds, and for almost every token the direct pool wins anyway. A two-hop that
 * answers in time is still compared; one that does not is left out rather than making everyone wait for it.
 */
const TWO_HOP_WAIT_MS = 2_500;
const POOL_CACHE_MS = 10_000;
const EMPTY_POOL_CACHE_MS = 60_000;
/** A direct pool at least this many times deeper (in what is sold) than the trade makes the trade's own price move about 2% or less. */
const DEEP_ENOUGH = 50n;

const isWsol = (t: TokenRef): boolean => t.address === WSOL_MINT;
/** How much of `mint` a pool holds: the yardstick for "deepest pool" among pools that share that token. */
const depthOf = (pool: LiquidityPool, mint: string): bigint => (pool.token0.address === mint ? pool.reserve0 : pool.reserve1);
const after = (amount: bigint, bps: bigint): bigint => (amount * (10_000n - bps)) / 10_000n;
const short = (a: string): string => `${a.slice(0, 6)}…`;

export class DirectSolanaProvider implements DexProvider {
  readonly id = 'aretia-sol';
  readonly name = 'Aretia Router';
  /** This provider puts the Aretia fee inside the transaction it builds, so it may be used while the fee is on. */
  readonly carriesAretiaFee = true;
  /**
   * A quote here reads pools from every venue and then simulates the swap on the real programs, one or two simulations per route. Through a
   * public node that takes well over the router's usual 8 seconds for a two-hop swap into a new token, and the answer is worth the wait.
   */
  readonly quoteTimeoutMs = 25_000;
  private readonly now: () => number;
  private readonly fee: AretiaFeeConfig;
  /** Why pools that were found could not be used in the quote being worked out (a simulation refusal, an unanswered check). */
  private skipped: string[] = [];
  /** How many pool readers failed (rather than finding nothing) while the quote being worked out was being read. */
  private venueMisses = 0;
  /**
   * What each venue said about each pair, kept for a few seconds. One quote reads five pairs from some twenty venues, over a hundred reads, and the
   * screen asks again every few seconds: through the RPC proxy (120 reads a minute per visitor) that alone made the node refuse, which tripped the
   * failure breaker and left only the outside aggregator. A pair with pools is trusted for 10 seconds, a pair with none for a minute (that rarely
   * changes), and a failed read never. Prices are still taken from the program by simulation on every quote, and the swap is re-checked when built.
   */
  private readonly poolCache = new Map<string, { at: number; pools: Promise<LiquidityPool[]> }>();

  constructor(private readonly deps: DirectSolanaDeps) {
    this.now = deps.now ?? Date.now;
    this.fee = deps.fee ?? DEFAULT_FEE_CONFIG;
  }

  supports(chain: SwapRequest['chain']): boolean {
    return chain === 'solana' && this.deps.registry.routable('solana').some((e) => e.mechanism === 'solana-program');
  }

  private track<T>(id: string, work: () => Promise<T>): Promise<T> {
    return this.deps.health ? this.deps.health.track(id, work) : work();
  }

  // ------------------------------------------------------------------ building and probing

  private stepOf(leg: Leg, user: string): RouteStep {
    return {
      tokenIn: leg.tokenIn,
      tokenOut: leg.tokenOut,
      programIn: leg.venue.programFor(leg.pool, leg.tokenIn.address),
      programOut: leg.venue.programFor(leg.pool, leg.tokenOut.address),
      amountIn: leg.amountIn,
      label: leg.venue.label(leg.pool, leg.amountIn, leg.minOut),
      swapInstruction: (i, o) => leg.venue.swapInstruction(user, leg.pool, leg.tokenIn, leg.tokenOut, i, o, leg.amountIn, leg.minOut),
    };
  }

  /** True when `from` or `to` is a token still trading on Aretia's own Solana curve (only once its mainnet program is wired). */
  private async onAretiaCurve(web3: typeof Web3, from: TokenRef, to: TokenRef): Promise<boolean> {
    const program = curveProgramFor('mainnet');
    if (!program) return false;
    const adapter = new AretiaCurveAdapter(web3, this.deps.rpc, program, this.now);
    const mints = [from.address, to.address].filter((m) => !SOLANA_HUBS.includes(m as (typeof SOLANA_HUBS)[number]));
    try {
      const found = await Promise.all(mints.map((m) => adapter.trading(m)));
      return found.some((f) => f !== null);
    } catch {
      return false;
    }
  }

  private async build(web3: typeof Web3, user: string, legs: Leg[], o: { nativeIn: boolean; nativeOut: boolean; closeWsol: boolean; tip?: { account: string; lamports: number }; prelude?: RouteBuildOptions['prelude']; postlude?: RouteBuildOptions['postlude']; priority?: number }, blockhash: string): Promise<BuiltRoute & { gasCharge?: bigint; gasChargeOut?: boolean }> {
    const built = await this.buildPlain(web3, user, legs, o, blockhash);
    // Gas-free: a wallet with almost no SOL paying in USDC/USDT has Aretia pay the network fee, and pays it back in that coin (sponsor.ts).
    // Sells too (owner 2026-12-19): a token sold for USDC/USDT pays the fee back from what the sale gives, later in the same transaction.
    // A gas-free trade is sent by Aretia's fee payer, the public way, so protected sending never becomes one.
    if (o.tip) return built;
    const first = legs[0]?.tokenIn.address;
    const last = o.nativeOut ? undefined : legs[legs.length - 1]?.tokenOut.address;
    let mint = first;
    let terms = first ? await shouldSponsor(this.deps.rpc, user, first, o.nativeIn, this.now(), this.deps.sponsorTerms) : null;
    if (!terms && last && last !== first) {
      terms = await shouldSponsor(this.deps.rpc, user, last, o.nativeIn, this.now(), this.deps.sponsorTerms);
      mint = last;
    }
    // Sells for SOL too (owner 2026-12-19): paid back in SOL from what the sell gave.
    if (!terms && o.nativeOut) {
      terms = await shouldSponsor(this.deps.rpc, user, SOL_OUT, o.nativeIn, this.now(), this.deps.sponsorTerms);
      mint = SOL_OUT;
    }
    if (!terms || !mint) return built;
    const s = sponsorTransaction(web3, built.transaction, terms, user, mint);
    return { ...built, transaction: s.transaction, gasCharge: s.charge, gasChargeOut: mint !== first };
  }

  private buildPlain(web3: typeof Web3, user: string, legs: Leg[], o: { nativeIn: boolean; nativeOut: boolean; closeWsol: boolean; tip?: { account: string; lamports: number }; prelude?: RouteBuildOptions['prelude']; postlude?: RouteBuildOptions['postlude']; priority?: number }, blockhash: string): Promise<BuiltRoute> {
    return buildRouteTransaction(web3, { user, steps: legs.map((l) => this.stepOf(l, user)), nativeIn: o.nativeIn, nativeOut: o.nativeOut, closeWsol: o.closeWsol, recentBlockhash: blockhash, ...(o.priority !== undefined ? { priorityMicroLamports: o.priority } : {}), ...(o.tip ? { tip: o.tip } : {}), ...(o.prelude ? { prelude: o.prelude } : {}), ...(o.postlude ? { postlude: o.postlude } : {}) });
  }

  /** A mint's decimals, read from the mint account itself (byte 44 for both token programs). */
  private async mintDecimals(mint: string): Promise<number> {
    const r = await this.deps.rpc<{ value: { data: [string, string] } | null }>('getAccountInfo', [mint, { encoding: 'base64', commitment: 'confirmed' }]);
    const d = r.value ? Uint8Array.from(atob(r.value.data[0]), (c) => c.charCodeAt(0)) : null;
    if (!d || d.length < 82 || d[44]! > 18) throw new SwingsError('invalid', 'The token being sold could not be read, so the Aretia fee could not be set up.');
    return d[44]!;
  }

  private async blockhash(): Promise<string> {
    return (await this.deps.rpc<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash;
  }

  /**
   * What the network is charging right now, in micro-lamports per compute unit: the 75th percentile of the paid fees in the last
   * slots, never below a floor. Undefined if the node cannot say, and the builder then uses its modest default. Never throws.
   */
  private async priorityFee(): Promise<number | undefined> {
    try {
      const r = await this.deps.rpc<{ prioritizationFee: number }[]>('getRecentPrioritizationFees', []);
      const paid = r.map((x) => x.prioritizationFee).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
      if (paid.length === 0) return undefined;
      return Math.max(MIN_PRIORITY_MICRO_LAMPORTS, paid[Math.floor((paid.length - 1) * 0.75)]!);
    } catch {
      return undefined;
    }
  }

  private simulate(built: BuiltRoute & { gasCharge?: bigint; gasChargeOut?: boolean }, user: string, route: { nativeIn: boolean; outputIsNative: boolean; amountIn: bigint; minOut: bigint }, watch: string[] = []): Promise<SolanaSimResult> {
    return simulateSolanaSwap(this.deps.rpc, built.transaction, {
      user,
      inAccount: built.inAccount,
      outAccount: built.outAccount,
      inputIsSol: route.nativeIn,
      outputIsSol: route.outputIsNative,
      // A gas-free trade also pays the network fee back in the coin being spent.
      // ...or, on a sell, out of what it gives, so that much less arrives.
      amountIn: route.amountIn + (built.gasChargeOut ? 0n : (built.gasCharge ?? 0n)),
      minOut: built.gasChargeOut && built.gasCharge ? (route.minOut > built.gasCharge ? route.minOut - built.gasCharge : 0n) : route.minOut,
      overheadLamports: OVERHEAD_LAMPORTS,
      watch,
    });
  }

  /** What the programs say these legs deliver, simulated from the user's accounts with a floor of 1 (a probe, not the real swap). */
  private async probe(web3: typeof Web3, request: SwapRequest, legs: Leg[], blockhash: string, watchMint?: string): Promise<{ received: bigint | null; watched: bigint | null }> {
    const nativeIn = isWsol(request.from);
    const built = await this.build(web3, request.account.address, legs, { nativeIn, nativeOut: false, closeWsol: false }, blockhash);
    const sim = await this.simulate(built, request.account.address, { nativeIn, outputIsNative: false, amountIn: request.amountIn, minOut: 1n }, watchMint ? [built.accounts[watchMint]!] : []);
    if (sim.blockers.length > 0) {
      this.skipped.push(...sim.blockers);
      return { received: null, watched: null };
    }
    const w = sim.watched[0];
    return { received: sim.verdict.received, watched: w ? (w.post ?? 0n) - (w.pre ?? 0n) : null };
  }

  /**
   * When every pool refuses the amount, the largest share of it (a halving ladder, tried together) that a pool will fill, written
   * in the units of the token being sold. Null when none of the shares can be filled or the token's decimals cannot be read.
   */
  private async largestFillable(web3: typeof Web3, request: SwapRequest, legs: Leg[], blockhash: string): Promise<string | null> {
    const leg = legs[0];
    if (!leg) return null;
    const divisors = [2n, 4n, 8n, 16n, 32n, 64n, 256n, 1024n, 8192n];
    const tries = divisors.map((d) => leg.amountIn / d).filter((a) => a > 0n);
    const outs = await Promise.all(tries.map((a) => this.legOut(web3, request, { ...leg, amountIn: a }, blockhash).catch(() => null)));
    const i = outs.findIndex((o) => o !== null);
    if (i < 0) return null;
    const decimals = await this.mintDecimals(leg.tokenIn.address);
    const n = Number(tries[i]!) / 10 ** decimals;
    return `${n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 6 })} of the token you are selling (a smaller amount than you entered)`;
  }

  /** One leg's output: exact local maths where the venue has it, otherwise the program's own answer by simulation. */
  private async legOut(web3: typeof Web3, request: SwapRequest, leg: Leg, blockhash: string): Promise<bigint | null> {
    if (leg.venue.localQuote) {
      try {
        return leg.venue.localQuote(leg.pool, leg.tokenIn, leg.amountIn);
      } catch {
        return null;
      }
    }
    const r = await this.probe(web3, { ...request, from: leg.tokenIn, amountIn: leg.amountIn }, [{ ...leg, minOut: 1n }], blockhash).catch(() => {
      this.skipped.push('the network did not answer the price check');
      return { received: null, watched: null };
    });
    return r.received !== null && r.received > 0n ? r.received : null;
  }

  // ------------------------------------------------------------------ route discovery

  private async cachedPools(venue: SolanaVenue, a: TokenRef, b: TokenRef): Promise<LiquidityPool[]> {
    const key = `${venue.id}|${[a.address, b.address].sort().join('|')}`;
    const hit = this.poolCache.get(key);
    if (hit) {
      const pools = await hit.pools.catch(() => null);
      if (pools !== null && this.now() - hit.at < (pools.length > 0 ? POOL_CACHE_MS : EMPTY_POOL_CACHE_MS)) return pools;
      if (this.poolCache.get(key) === hit) this.poolCache.delete(key);
    }
    const entry = { at: this.now(), pools: this.track(venue.id, () => venue.getPools(a, b)) };
    this.poolCache.set(key, entry);
    entry.pools.catch(() => {
      if (this.poolCache.get(key) === entry) this.poolCache.delete(key);
    });
    return entry.pools;
  }

  private async poolsOf(venues: SolanaVenue[], a: TokenRef, b: TokenRef): Promise<{ venue: SolanaVenue; pool: LiquidityPool }[]> {
    const lists = await Promise.all(
      venues.map(async (venue) => {
        try {
          return (await this.cachedPools(venue, a, b)).filter((p) => p.status === 'active').map((pool) => ({ venue, pool }));
        } catch {
          this.venueMisses++;
          return [];
        }
      }),
    );
    return lists.flat();
  }

  /**
   * How much the trade's own size costs: the fill against a hundredth of the amount scaled up, both priced the same way
   * (exact maths or the program). Null when the small trade cannot be priced.
   */
  private async impactOf(web3: typeof Web3, request: SwapRequest, leg: Leg, out: bigint, blockhash: string): Promise<number | null> {
    const small = leg.amountIn / 100n;
    if (small <= 0n) return null;
    const o = await this.legOut(web3, request, { ...leg, amountIn: small }, blockhash).catch(() => null);
    if (o === null) return null;
    const ideal = o * 100n;
    return ideal > out ? Number(((ideal - out) * 10_000n) / ideal) : 0;
  }

  /** Every route that can fill `req` (direct, two-hop, split), best first. Throws no-route when none can. */
  private async findPlans(web3: typeof Web3, req: SwapRequest, venues: SolanaVenue[], blockhashPending: Promise<string>): Promise<{ plans: Plan[]; read: string }> {
    const { from, to } = req;
    const request = req;
    this.skipped = [];
    this.venueMisses = 0;
    const hubs = SOLANA_HUBS.filter((h) => h !== from.address && h !== to.address).map((address): TokenRef => ({ chain: 'solana', address }));

    // Read every pool the plans might use, in parallel.
    // The blockhash is asked for at the same time, so it costs no extra wait, and if the node cannot answer it the quote fails at once instead of after the pools.
    // The direct pools are read first. Two-hop routes (five more pair lookups across every venue) are only looked for when there is no direct pool,
    // or none deep enough for the trade: with a deep direct pool they would almost never win, and they cost over a hundred reads.
    const [blockhash, direct] = await Promise.all([blockhashPending, this.poolsOf(venues, from, to)]);
    const deepDirect = direct.some(({ pool }) => depthOf(pool, from.address) >= request.amountIn * DEEP_ENOUGH);
    const hopHubs = deepDirect ? [] : hubs;
    const viaHubs = await Promise.all(hopHubs.flatMap((h) => [this.poolsOf(venues, from, h), this.poolsOf(venues, h, to)]));
    const plans: Plan[] = [];

    // 2. Two hops through each hub: the deepest pool for each leg, checked by simulating the whole transaction. Each hub needs two
    // simulations one after the other, so the hubs are worked on together, not one after another: the quote has a time limit, and
    // doing them in turn made a two-hop swap into a new token take twice as long as it needs to.
    const twoHopsPending = Promise.all(
      hopHubs.map(async (hub, k): Promise<Plan | null> => {
        const first = viaHubs[k * 2]!;
        const second = viaHubs[k * 2 + 1]!;
        if (first.length === 0 || second.length === 0) return null;
        const deepest = (xs: typeof first): (typeof first)[number] => xs.reduce((x, y) => (depthOf(y.pool, hub.address) > depthOf(x.pool, hub.address) ? y : x));
        const p1 = deepest(first);
        const p2 = deepest(second);
        try {
          const leg1: Leg = { venue: p1.venue, pool: p1.pool, tokenIn: from, tokenOut: hub, amountIn: request.amountIn, minOut: 1n };
          const leg2: Leg = { venue: p2.venue, pool: p2.pool, tokenIn: hub, tokenOut: to, amountIn: 1n, minOut: 1n };
          // Pass 1: learn what the first hop delivers, from the intermediate account's balance change.
          const learned = await this.probe(web3, req, [leg1, leg2], blockhash, hub.address);
          if (learned.watched === null) return null;
          const out1 = learned.watched + leg2.amountIn;
          // Pass 2: sell slightly less than that, then read the real final output.
          const hop2In = after(out1, HOP_BUFFER_BPS);
          if (hop2In <= 0n) return null;
          const legs: Leg[] = [{ ...leg1, minOut: hop2In }, { ...leg2, amountIn: hop2In }];
          const final = await this.probe(web3, req, legs, blockhash);
          if (final.received === null || final.received <= 0n) return null;
          return {
            shape: 'two-hop',
            legs,
            legOuts: [hop2In, final.received],
            amountOut: final.received,
            impactBps: null,
            reasons: [`Two hops through ${hub.address === WSOL_MINT ? 'SOL' : short(hub.address)}: ${p1.venue.name} then ${p2.venue.name}. The whole transaction was simulated on the real programs.`],
          };
        } catch {
          // This hub cannot carry the trade from this account; the others still can.
          return null;
        }
      }),
    );

    // 1. Direct, through each pool.
    const directLegs: Leg[] = direct.map(({ venue, pool }) => ({ venue, pool, tokenIn: from, tokenOut: to, amountIn: request.amountIn, minOut: 1n }));
    const directOuts = await Promise.all(directLegs.map((leg) => this.legOut(web3, req, leg, blockhash).catch(() => null)));
    const directPlans: Plan[] = [];
    directLegs.forEach((leg, i) => {
      const out = directOuts[i];
      if (out === null || out === undefined) return;
      directPlans.push({
        shape: 'direct',
        legs: [leg],
        legOuts: [out],
        amountOut: out,
        impactBps: null,
        reasons: [`${leg.venue.name} pool ${short(leg.pool.ref.address)} ${leg.venue.localQuote ? "priced by Aretia's own exact maths" : 'priced by the program itself (simulated from your account)'}.`],
      });
    });
    plans.push(...directPlans);
    directPlans.sort((a, b) => (a.amountOut > b.amountOut ? -1 : a.amountOut < b.amountOut ? 1 : 0));
    // How much the trade's own size costs is measured while the two-hop routes are still being worked out, not before them.
    const impactPending = directPlans[0] ? this.impactOf(web3, req, directPlans[0].legs[0]!, directPlans[0].amountOut, blockhash).catch(() => null) : Promise.resolve(null);


    // Two-hop routes: all of them, if there is no direct pool to fall back on; otherwise only those that answer within a short window.
    const twoHops = directPlans.length === 0 ? await twoHopsPending : await Promise.race([twoHopsPending, new Promise<null>((res) => setTimeout(() => res(null), TWO_HOP_WAIT_MS))]);
    if (directPlans[0]) directPlans[0].impactBps = await impactPending;
    for (const plan of twoHops ?? []) if (plan) plans.push(plan);

    // 3. Split a large trade between the two best direct pools when that pays measurably more.
    const best = directPlans[0];
    if (best && best.impactBps !== null && best.impactBps >= SPLIT_IMPACT_BPS && directPlans.length >= 2) {
      const a = directPlans[0]!.legs[0]!;
      const b = directPlans[1]!.legs[0]!;
      let bestSplit: Plan | null = null;
      for (const shareA of [7_000n, 5_000n]) {
        const amountA = (request.amountIn * shareA) / 10_000n;
        const amountB = request.amountIn - amountA;
        if (amountA <= 0n || amountB <= 0n) continue;
        try {
          const legA: Leg = { ...a, amountIn: amountA };
          const legB: Leg = { ...b, amountIn: amountB };
          const [outA, outB] = await Promise.all([this.legOut(web3, req, legA, blockhash), this.legOut(web3, req, legB, blockhash)]);
          if (outA === null || outB === null) continue;
          const pct = Number(shareA) / 100;
          const plan: Plan = {
            shape: 'split',
            legs: [legA, legB],
            legOuts: [outA, outB],
            amountOut: outA + outB,
            impactBps: null,
            reasons: [`Split ${pct}% / ${100 - pct}% between ${a.venue.name} ${short(a.pool.ref.address)} and ${b.venue.name} ${short(b.pool.ref.address)}, in one transaction.`],
          };
          if (!bestSplit || plan.amountOut > bestSplit.amountOut) bestSplit = plan;
        } catch {
          // This split could not be priced.
        }
      }
      if (bestSplit && bestSplit.amountOut > best.amountOut && ((bestSplit.amountOut - best.amountOut) * 10_000n) / best.amountOut >= SPLIT_MIN_GAIN_BPS) plans.push(bestSplit);
    }

    if (plans.length === 0) {
      // Pools were found but none could be used: say why, because "no pool" would send the user looking in the wrong place.
      if (direct.length > 0 && this.skipped.length > 0) {
        const why = [...new Set(this.skipped)].slice(0, 2).join('; ');
        // A pool that cannot pay out the whole amount may still take a smaller one: find the most it takes, so the person is told a number to use.
        const room = /cannot take that much/.test(why) ? await this.largestFillable(web3, req, directLegs, blockhash).catch(() => null) : null;
        const roomNote = room === null ? '' : ` The most this pool can take right now is about ${room}.`;
        throw new SwingsError('no-route', `Aretia found a pool for this pair but could not price the trade from your account: ${why}.${roomNote}${/lamport|insufficient|rent|funds/i.test(why) ? ' A first swap into a token also needs a little extra SOL for the new token account and fees.' : ''}`);
      }
      // A reader that failed is not the same as a pool that does not exist: saying "no pool" would send the user away from a token that may trade fine.
      if (direct.length === 0 && this.venueMisses > 0) throw new SwingsError('provider-failed', 'Some of the places Aretia reads pools from did not answer, so this may be temporary and the token may well have a pool. Try again in a moment.');
      throw new SwingsError('no-route', 'No pool Aretia reads directly can fill this trade.');
    }
    plans.sort((x, y) => (x.amountOut !== y.amountOut ? (x.amountOut > y.amountOut ? -1 : 1) : x.legs.length - y.legs.length));
    const counts = new Map<string, number>();
    for (const d of direct) counts.set(d.venue.name, (counts.get(d.venue.name) ?? 0) + 1);
    const read = [...counts].map(([name, n]) => `${n} ${name} pool${n === 1 ? '' : 's'} read`).join(', ');
    return { plans, read };
  }
  async getQuote(request: SwapRequest): Promise<Quote> {
    if (request.chain !== 'solana') throw new SwingsError('invalid', 'The Aretia Solana router only swaps on Solana.');
    const from = normalizeTokenRef('solana', request.from.address);
    const to = normalizeTokenRef('solana', request.to.address);
    if (!from || !to || from.address === to.address) throw new SwingsError('invalid', 'Choose two different, valid tokens.');
    if (request.amountIn <= 0n) throw new SwingsError('invalid', 'Enter an amount above zero.');
    const web3 = await this.deps.web3();
    // A token still on Aretia's own curve already pays Aretia 0.58% inside the curve trade, so the router adds no second fee to it.
    const onAretiaCurve = await this.onAretiaCurve(web3, from, to);
    // The Aretia fee comes out of the amount entered, in the asset being sold; the rest is what is routed and swapped.
    const feePlan = onAretiaCurve ? ({ state: 'off', fee: 0n, net: request.amountIn, treasury: null, reasons: [], offBecause: 'policy' } as const) : planAretiaFee(request.amountIn, 'solana', this.fee, from.address);
    if (feePlan.state === 'blocked') throw new SwingsError('config-missing', feePlan.reasons.join(' '));
    if (feePlan.net <= 0n) throw new SwingsError('invalid', 'The amount is too small once the Aretia fee is taken out.');
    if (!this.supports('solana')) throw new SwingsError('no-route', 'No Solana venue is available right now.');

    const req: SwapRequest = { ...request, from, to, amountIn: feePlan.net };
    const venues = createSolanaVenues(web3, this.deps.rpc, this.deps.registry, this.now);
    const blockhashPending = this.blockhash();
    blockhashPending.catch(() => undefined);
    const { plans, read } = await this.findPlans(web3, req, venues, blockhashPending);
    const chosen = plans[0]!;
    const slip = BigInt(request.slippageBps);
    const minOut = after(chosen.amountOut, slip);
    if (minOut <= 0n) throw new SwingsError('no-route', 'The route pays too little to set a minimum.');

    const legs = this.finalLegs(chosen, minOut, slip);
    if (legs.some((l) => l.minOut <= 0n)) throw new SwingsError('no-route', 'The route pays too little to set a minimum.');
    // A sale (a token sold for SOL or a main stablecoin) pays the Aretia fee from what it gives, after the swap.
    const sell = feePlan.state === 'off' && feePlan.offBecause === 'token' ? planSellFee(minOut, 'solana', this.fee, from.address, to.address) : null;
    if (sell?.state === 'blocked') throw new SwingsError('config-missing', sell.reasons.join(' '));
    const sellFee: SolanaRaw['sellFee'] = sell?.state === 'ready' ? { amount: sell.fee, treasury: sell.treasury, mint: to.address, native: isWsol(to) } : undefined;
    const cut = sellFee?.amount ?? 0n;

    // The Aretia fee, taken in the same transaction: SOL for a swap that starts in SOL, otherwise USDC or USDT (paying with any other token carries no fee).
    const fee: SolanaRaw['fee'] = feePlan.state === 'ready' && feePlan.fee > 0n ? { amount: feePlan.fee, treasury: feePlan.treasury, mint: from.address, native: isWsol(from) } : undefined;

    const label = (p: Plan): string => (p.shape === 'direct' ? p.legs[0]!.venue.name : p.shape === 'two-hop' ? 'two hops' : 'split');
    const compared = plans.slice(0, 5).map((p) => `${label(p)} pays ${p.amountOut}`).join('; ') + (plans.length > 5 ? `; and ${plans.length - 5} more that pay less` : '');
    const fetchedAt = this.now();
    const raw: SolanaRaw = { shape: chosen.shape, legs, nativeIn: isWsol(from), nativeOut: isWsol(to), reasons: [`Compared: ${compared}.`, ...(read ? [`${read}.`] : []), ...chosen.reasons, ...(fee ? [`Aretia fee: ${fee.amount} (raw, ${FEE_PERCENT} of the amount entered) is sent to ${fee.treasury.slice(0, 6)}… in the same transaction, in ${fee.native ? 'SOL' : 'the stablecoin you are paying with'}.`] : []), ...(sellFee ? [`Aretia fee: ${sellFee.amount} (raw, ${FEE_PERCENT} of the minimum you receive) is sent to ${sellFee.treasury.slice(0, 6)}… from what the sale gives, in the same transaction.`] : [])], ...(fee ? { fee } : {}), ...(sellFee ? { sellFee } : {}) };
    return {
      id: `aretia-sol:${fetchedAt}:${from.address.slice(0, 6)}:${to.address.slice(0, 6)}`,
      providerId: this.id,
      request: { ...req, amountIn: request.amountIn },
      inAmount: feePlan.net,
      expectedOut: chosen.amountOut - cut,
      minOut: minOut - cut,
      priceImpactBps: chosen.impactBps,
      route: { legs: chosen.legs.map((l) => ({ venue: l.venue.name, from: l.tokenIn, to: l.tokenOut, shareBps: chosen.shape === 'split' ? Number((l.amountIn * 10_000n) / feePlan.net) : 10_000 })) },
      costs: { network: null, provider: null, aretiaFee: fee ? { amount: fee.amount, asset: from } : sellFee ? { amount: sellFee.amount, asset: to } : { amount: 0n, asset: null } },
      fetchedAt,
      expiresAt: fetchedAt + SOLANA_QUOTE_TTL_MS,
      raw,
    };
  }

  private rawOf(l: Leg): LegRaw {
    return { entryId: l.venue.id, poolAddress: l.pool.ref.address, tokenIn: l.tokenIn.address, tokenOut: l.tokenOut.address, amountIn: l.amountIn, minOut: l.minOut, };
  }

  /**
   * Each leg's on-chain floor. Hop 1 must deliver at least what hop 2 sells; the last leg ends at the plan's minimum.
   * A split's legs each carry the same slippage on their own expected share, so the sum is never under the minimum.
   */
  private finalLegs(plan: Plan, minOut: bigint, slip: bigint): LegRaw[] {
    if (plan.shape === 'two-hop') return [{ ...this.rawOf(plan.legs[0]!), minOut: plan.legs[1]!.amountIn }, { ...this.rawOf(plan.legs[1]!), minOut }];
    if (plan.shape === 'split') return plan.legs.map((l, i) => ({ ...this.rawOf(l), minOut: after(plan.legOuts[i]!, slip) }));
    return [{ ...this.rawOf(plan.legs[0]!), minOut }];
  }

  /** Reads every pool of these legs again, now, and rebuilds the legs from what is on-chain at this moment. */
  private async restore(venues: SolanaVenue[], raw: LegRaw[]): Promise<Leg[]> {
    const legs: Leg[] = [];
    for (const l of raw) {
      const venue = venues.find((v) => v.id === l.entryId);
      const tokenIn: TokenRef = { chain: 'solana', address: l.tokenIn };
      const tokenOut: TokenRef = { chain: 'solana', address: l.tokenOut };
      const pool = venue ? (await this.track(venue.id, () => venue.getPools(tokenIn, tokenOut))).find((p) => p.ref.address === l.poolAddress && p.status === 'active') : undefined;
      if (!venue || !pool) throw new SwingsError('no-route', 'A pool in this quote is no longer available. Get a new quote.');
      legs.push({ venue, pool, tokenIn, tokenOut, amountIn: l.amountIn, minOut: l.minOut });
    }
    return legs;
  }

  // ------------------------------------------------------------------ building the real transaction

  async buildTransaction(quote: Quote): Promise<PreparedSwap> {
    if (quote.providerId !== this.id) throw new SwingsError('invalid', 'This quote was not made by the Aretia router.');
    if (this.now() >= quote.expiresAt) throw new SwingsError('expired', 'This quote has expired. Get a new one.');
    const raw = quote.raw as SolanaRaw;
    const { request } = quote;
    for (const l of raw.legs) {
      const st = this.deps.registry.effectiveStatus(l.entryId);
      if (st !== 'ACTIVE' && st !== 'DEGRADED') throw new SwingsError('not-enabled', `${this.deps.registry.get(l.entryId)?.name ?? l.entryId} is not accepting swaps right now.`);
    }
    const web3 = await this.deps.web3();
    const user = request.account.address;
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (raw.legs.some((l) => this.deps.registry.effectiveStatus(l.entryId) === 'DEGRADED')) warnings.push('A venue in this route has been unreliable recently.');
    const venues = createSolanaVenues(web3, this.deps.rpc, this.deps.registry, this.now);

    // 1. Read every pool in the route again, now, and rebuild the legs from what is on-chain at this moment.
    const mainLegs = await this.restore(venues, raw.legs);
    if (raw.shape === 'direct') {
      const l = mainLegs[0]!;
      if (l.venue.localQuote && l.venue.localQuote(l.pool, l.tokenIn, l.amountIn) < quote.minOut) blockers.push('The price has moved since the quote: the pool would now pay less than your minimum. Get a new quote.');
    }
    // A two-hop route sells at hop 2 a little less than hop 1 delivers. Prices move between the quote and now, so what
    // hop 1 delivers is measured again, on the programs, and hop 2 is sized from that. The final minimum is unchanged.
    if (raw.shape === 'two-hop' && mainLegs.length === 2) {
      try {
        const [first, second] = mainLegs as [Leg, Leg];
        const hub = first.tokenOut;
        const learned = await this.probe(web3, { ...request, amountIn: first.amountIn }, [{ ...first, minOut: 1n }, { ...second, amountIn: 1n, minOut: 1n }], await this.blockhash(), hub.address);
        if (learned.watched !== null) {
          const hop2In = after(learned.watched + 1n, HOP_BUFFER_BPS);
          if (hop2In > 0n) {
            first.minOut = hop2In;
            second.amountIn = hop2In;
          }
        }
      } catch {
        // Keep the quoted sizes: the whole transaction is still simulated below, and a bad fit blocks the swap.
      }
    }
    const legs = mainLegs;
    // What leaves the wallet in all: the amount swapped and the Aretia fee, taken from the amount the user entered.
    const totalIn = quote.inAmount + (raw.fee?.amount ?? 0n);
    if (raw.fee) warnings.push(`The Aretia fee of ${raw.fee.amount} (raw, ${FEE_PERCENT}) is taken from the amount you entered, in ${raw.fee.native ? 'SOL' : 'the stablecoin you are paying with'}, in this same transaction.`);

    // 2. wSOL handling: never close a wSOL account that already holds something.
    const wsolAccount = ataAddress(web3, user, WSOL_MINT, TOKEN_PROGRAM_ID);
    const wsol = await this.deps.rpc<{ value: { data: [string, string] } | null }>('getAccountInfo', [wsolAccount, { encoding: 'base64', commitment: 'confirmed' }]);
    const wsolHolds = wsol.value
      ? (() => {
          const d = Uint8Array.from(atob(wsol.value.data[0]), (c) => c.charCodeAt(0));
          return d.length >= 72 && new DataView(d.buffer).getBigUint64(64, true) > 0n;
        })()
      : false;
    const closeWsol = !wsolHolds;
    const outputIsNativeNow = raw.nativeOut && closeWsol;
    if (raw.nativeOut && wsolHolds) warnings.push('You already hold wrapped SOL, so the SOL you receive stays as wrapped SOL in that account instead of being unwrapped.');
    if (raw.shape === 'two-hop') warnings.push('This route has two swaps. A very small amount of the intermediate token can stay in your wallet.');
    if (raw.shape === 'split') warnings.push('This trade is split between two pools in a single transaction: both swaps happen together or not at all.');

    // Protected sending: the tip is part of the transaction the user signs, so the review screen shows it and nothing is taken later.
    const protect = request.execution?.protect === true;
    const tipLamports = protect ? checkTip(request.execution?.tipLamports ?? DEFAULT_TIP_LAMPORTS) : 0;
    if (protect) warnings.push(`Protected sending is on: this swap will be sent privately through Jito, with a tip of ${tipLamports} lamports (${tipLamports / 1e9} SOL). It lowers the chance of being sandwiched; it is not a guarantee.`);
    // The Aretia fee is one transfer, made before the swap: SOL straight to the fee address, or USDC or USDT into the fee
    // address's account for it (opened if it is new; the user pays its rent once).
    const fee = raw.fee;
    let prelude: RouteBuildOptions['prelude'];
    if (fee) {
      if (fee.native) {
        prelude = () => ({ ixs: [solTransferInstruction(web3, user, fee.treasury, fee.amount)], steps: [`Aretia fee: send ${fee.amount} lamports (${FEE_PERCENT}) to ${fee.treasury.slice(0, 6)}….`] });
      } else {
        const program = mainLegs[0]!.venue.programFor(mainLegs[0]!.pool, fee.mint);
        const decimals = await this.mintDecimals(fee.mint);
        prelude = (accounts) => {
          const dest = ataAddress(web3, fee.treasury, fee.mint, program);
          return {
            ixs: [createAtaIdempotentInstruction(web3, user, dest, fee.treasury, fee.mint, program), transferCheckedInstruction(web3, program, accounts[fee.mint]!, fee.mint, dest, user, fee.amount, decimals)],
            steps: [`Aretia fee: send ${fee.amount} (raw, ${FEE_PERCENT}) of the stablecoin you are paying with to ${fee.treasury.slice(0, 6)}… (you pay the new account's rent only if it is new).`],
          };
        };
      }
    }
    // The Aretia fee on a sale: one transfer after the swap, from what it gave, to the fee address (its token account opened if new).
    const sellFee = raw.sellFee;
    let postlude: RouteBuildOptions['postlude'];
    if (sellFee) {
      warnings.push(`The Aretia fee of ${sellFee.amount} (raw, ${FEE_PERCENT}) is taken from what this sale gives, in this same transaction. The amount shown is what you receive after it.`);
      if (sellFee.native && outputIsNativeNow) {
        postlude = () => ({ ixs: [solTransferInstruction(web3, user, sellFee.treasury, sellFee.amount)], steps: [`Aretia fee: send ${sellFee.amount} lamports (${FEE_PERCENT}) of the SOL received to ${sellFee.treasury.slice(0, 6)}….`] });
      } else {
        const last = mainLegs[mainLegs.length - 1]!;
        const program = last.venue.programFor(last.pool, sellFee.mint);
        const decimals = await this.mintDecimals(sellFee.mint);
        postlude = (accounts) => {
          const dest = ataAddress(web3, sellFee.treasury, sellFee.mint, program);
          return {
            ixs: [createAtaIdempotentInstruction(web3, user, dest, sellFee.treasury, sellFee.mint, program), transferCheckedInstruction(web3, program, accounts[sellFee.mint]!, sellFee.mint, dest, user, sellFee.amount, decimals)],
            steps: [`Aretia fee: send ${sellFee.amount} (raw, ${FEE_PERCENT}) of what you received to ${sellFee.treasury.slice(0, 6)}….`],
          };
        };
      }
    }
    // The blockhash and the going fee are read together, so the wait is one round trip, and as late as possible: a blockhash lasts about a minute.
    const [blockhash, priority] = await Promise.all([this.blockhash(), this.priorityFee()]);
    const built = await this.build(web3, user, legs, { nativeIn: raw.nativeIn, nativeOut: raw.nativeOut, closeWsol, ...(protect ? { tip: { account: pickTipAccount(), lamports: tipLamports } } : {}), ...(prelude ? { prelude } : {}), ...(postlude ? { postlude } : {}), ...(priority !== undefined ? { priority } : {}) }, blockhash);

    // 3. Run the exact transaction through the real programs and judge it by what it does to the wallet.
    if (blockers.length === 0) {
      const sim = await this.simulate(built, user, { nativeIn: raw.nativeIn, outputIsNative: outputIsNativeNow, amountIn: totalIn, minOut: quote.minOut });
      blockers.push(...sim.blockers);
      if (sim.opensOutputAccount) warnings.push('This swap opens a token account in your wallet, which costs a small amount of SOL.');
    }

    const payload: SolanaSwapPayload = { transaction: built.transaction, steps: built.steps, plannedAt: this.now(), ...(protect ? { protectedSubmission: { tipLamports } } : {}) };
    warnings.push(...built.steps.map((s) => `Transaction step: ${s}`));
    return { quoteId: quote.id, chain: 'solana', payload, simulation: { ok: blockers.length === 0, blockers, warnings }, preparedAt: this.now() };
  }
}
