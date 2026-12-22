/**
 * The chain registry of the Market Indexer. Configuration, not code: a chain is a row here, and what the indexer does on it
 * follows from the adapters registered for it (dexes.ts). A chain is only called supported when an adapter with evidence exists.
 */
import { CHAINS, type ChainId } from '../core/types.js';
import { HUB_TOKENS } from '../dex/hubs.js';
import { WRAPPED_NATIVE } from '../dex/entries.js';
import { FREE_EVM_RPC, FREE_SOLANA_RPC } from '../rpc/endpoints.js';
import type { EndpointInput } from '../rpc/pool.js';

/** The networks the indexer covers. Robinhood Chain needs migration 0019 (the tables' chain check) before its adapter is switched on. */
export const MI_CHAINS = ['solana', 'ethereum', 'base', 'bnb', 'polygon', 'robinhood'] as const satisfies readonly ChainId[];
export type MiChain = (typeof MI_CHAINS)[number];
export const isMiChain = (v: unknown): v is MiChain => typeof v === 'string' && (MI_CHAINS as readonly string[]).includes(v);

export type EvmMiChain = Exclude<MiChain, 'solana'>;
export const EVM_MI_CHAINS = MI_CHAINS.filter((c): c is EvmMiChain => c !== 'solana');

export interface QuoteToken {
  address: string;
  symbol: string;
  decimals: number;
  /** 'usd': one token is one dollar for ranking purposes (a major stablecoin). 'native': the chain's wrapped native coin. */
  role: 'usd' | 'native';
}

export interface MiChainConfig {
  id: MiChain;
  name: string;
  kind: 'solana' | 'evm';
  /** Blocks a log must be buried under before it is trusted. Deeper where a chain reorganises more. */
  confirmations: number;
  /** Blocks read per getLogs call at most. */
  maxRange: number;
  /** Pool addresses per getLogs call. Public nodes allow 10; a paid node can take more (MI_ADDRESS_BATCH_<CHAIN>). */
  addressBatch: number;
  /** On the first run, how many blocks back to start. */
  lookback: number;
  quoteTokens: readonly QuoteToken[];
  /** The nodes the RPC Pool shares its work among: a configured node first (it is given more weight), then the free public ones. */
  rpcUrls: readonly EndpointInput[];
  /**
   * The furthest behind the chain an adapter may start a run: if it is further behind (a free node could not keep up, or it was off for
   * days) it skips ahead to this many blocks behind instead of chasing the whole gap. The skipped range is reported, and an admin
   * backfill can read it later. A market indexer is worth most on recent trades.
   */
  maxLagBlocks: number;
}

const USD_SYMBOLS = new Set(['USDC', 'USDT', 'DAI', 'USDG']);

/** Uniswap V4 pools hold the chain's own coin as address zero; it is the native quote just as the wrapped coin is. */
export const NATIVE_ADDRESS = '0x0000000000000000000000000000000000000000';

const quotesOf = (chain: EvmMiChain): QuoteToken[] => [
  ...(HUB_TOKENS[chain] ?? []).map((h) => ({
    address: h.address,
    symbol: h.symbol,
    decimals: h.decimals,
    role: (h.address === WRAPPED_NATIVE[chain] ? 'native' : USD_SYMBOLS.has(h.symbol) ? 'usd' : 'native') as QuoteToken['role'],
  })),
  { address: NATIVE_ADDRESS, symbol: CHAINS[chain].nativeSymbol, decimals: CHAINS[chain].nativeDecimals, role: 'native' as const },
];

/** Reorg-safety depth per chain. Conservative; an operator can raise it with MI_CONFIRMATIONS_<CHAIN>. */
const rpsOf = (v: string | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0.5 && n <= 100 ? n : 20;
};
const CONFIRMATIONS: Readonly<Record<EvmMiChain, number>> = { ethereum: 12, bnb: 15, polygon: 64, base: 10, robinhood: 20 };
const MAX_RANGE: Readonly<Record<EvmMiChain, number>> = { ethereum: 500, bnb: 250, polygon: 1000, base: 1000, robinhood: 4000 }; // Robinhood: 0.25 s blocks, and its node allows 30,000 blocks per getLogs (10,000,000 with an address filter)

/**
 * How far behind a run may start before it skips ahead. It must land inside what the free nodes still serve: publicnode refuses logs older
 * than about 10,000 blocks as "archive" (measured on BNB Chain 2026-12-22: 10,000 back served, 12,000 refused). BNB was 48,000 (six hours),
 * so after the 18 Dec outage every run skipped to a block no free node would read and the chain stood still for four days.
 * Ethereum keeps six hours (1,800 blocks); BNB about 45 minutes; Polygon and Base about four and a half hours.
 */
const MAX_LAG: Readonly<Record<EvmMiChain, number>> = { ethereum: 1_800, bnb: 6_000, polygon: 8_000, base: 8_000, robinhood: 86_400 };

const SOLANA_QUOTES: readonly QuoteToken[] = [
  { address: 'So11111111111111111111111111111111111111112', symbol: 'WSOL', decimals: 9, role: 'native' },
  { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6, role: 'usd' },
  { address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', symbol: 'USDT', decimals: 6, role: 'usd' },
];

export function chainConfig(chain: MiChain, env: Record<string, string | undefined> = {}): MiChainConfig {
  if (chain === 'solana') {
    const own = (env.MI_RPC_SOLANA ?? env.SOLANA_RPC_URL)?.trim();
    // Only finalized transactions are read, so there is no confirmation depth; `lookback` is seconds of history to read on the first run.
    return { id: 'solana', name: CHAINS.solana.name, kind: 'solana', confirmations: 0, maxRange: 0, addressBatch: 0, lookback: 3_600, quoteTokens: SOLANA_QUOTES, rpcUrls: [...(own && /^https:\/\/[^\s]+$/.test(own) ? [{ url: own, weight: 4, rps: 20 }] : []), ...FREE_SOLANA_RPC], maxLagBlocks: 0 };
  }
  const upper = chain.toUpperCase();
  // MI_RPC_<CHAIN> wins; otherwise the node the token registry already uses (EVM_RPC_<CHAIN>) is reused.
  const override = (env[`MI_RPC_${upper}`] ?? env[`EVM_RPC_${upper}`])?.trim();
  const confirmations = Number(env[`MI_CONFIRMATIONS_${upper}`]);
  const batch = Number(env[`MI_ADDRESS_BATCH_${upper}`]);
  const lagCap = Number(env[`MI_MAX_LAG_BLOCKS_${upper}`]);
  return {
    id: chain,
    name: CHAINS[chain].name,
    kind: 'evm',
    confirmations: Number.isInteger(confirmations) && confirmations >= 0 && confirmations <= 1000 ? confirmations : CONFIRMATIONS[chain],
    maxRange: MAX_RANGE[chain],
    addressBatch: Number.isInteger(batch) && batch >= 1 && batch <= 200 ? batch : 10,
    lookback: 300,
    quoteTokens: quotesOf(chain),
    // A configured node comes first (server-side secret, may carry a key); the public ones are the fallback.
    // MI_RPC_RPS_<CHAIN> caps how fast the configured node is asked (default 20 a second); a free node named there is not listed twice.
    rpcUrls: [
      ...(override && /^https:\/\/[^\s]+$/.test(override) ? [{ url: override, weight: 4, rps: rpsOf(env[`MI_RPC_RPS_${upper}`]) }] : []),
      ...FREE_EVM_RPC[chain].filter((e) => (typeof e === 'string' ? e : e.url) !== override),
    ],
    maxLagBlocks: Number.isInteger(lagCap) && lagCap >= 100 ? lagCap : MAX_LAG[chain],
  };
}

export function quoteOf(chain: MiChain, address: string, env: Record<string, string | undefined> = {}): QuoteToken | null {
  return chainConfig(chain, env).quoteTokens.find((q) => q.address === address.toLowerCase()) ?? null;
}
