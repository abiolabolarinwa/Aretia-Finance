/**
 * The tokens created on Aretia, as market rows: what the token page's left list shows for someone who came from Launch Box (owner
 * 2026-12-27), and what lets that page open at once, without looking the token up first. Launch Box hands over the list it has already
 * read; after a refresh of the token page it is read here.
 */
import type { LaunchView } from '../swings/launchbox/core.js';
import type { ChainId } from '../swings/core/types.js';
import type { MarketRow } from '../swings/market/types.js';

type Launch = Pick<LaunchView, 'chain' | 'address' | 'symbol' | 'name' | 'decimals' | 'createdAt' | 'priceUsd' | 'change24h' | 'volume24hUsd' | 'liquidityUsd' | 'capUsd' | 'capKind' | 'pool'>;

export function launchRow(l: Launch, now: number): MarketRow {
  return {
    chain: l.chain,
    address: l.address,
    symbol: l.symbol || '?',
    quoteSymbol: l.pool?.quoteSymbol ?? '',
    name: l.name,
    icon: null,
    decimals: l.decimals,
    pool: l.pool?.address ?? '',
    priceUsd: l.priceUsd,
    capUsd: l.capUsd,
    capIsFdv: l.capKind === 'fdv',
    ageMs: l.createdAt === null ? null : Math.max(0, now - l.createdAt),
    txns24h: null,
    volume24hUsd: l.volume24hUsd,
    traders24h: null,
    change: { m5: null, h1: null, h6: null, h24: l.change24h },
    liquidityUsd: l.liquidityUsd,
    risk: null,
    fresh: false,
  };
}

let kept: MarketRow[] = [];
export function keepLaunches(list: readonly Launch[]): void {
  const now = Date.now();
  kept = list.map((l) => launchRow(l, now));
}
export const keptLaunches = (): readonly MarketRow[] => kept;
export const keptLaunch = (chain: ChainId, address: string): MarketRow | undefined =>
  kept.find((r) => r.chain === chain && (chain === 'solana' ? r.address === address : r.address.toLowerCase() === address.toLowerCase()));

/** Reads the list again. On a failure what is already known stays. */
export async function readLaunches(doFetch: typeof fetch = (i, n) => fetch(i, n)): Promise<readonly MarketRow[]> {
  try {
    const res = await doFetch('/api/launchbox', { headers: { accept: 'application/json' } });
    if (res.ok) {
      const list = ((await res.json()) as { launches?: Launch[] }).launches;
      if (Array.isArray(list) && list.length > 0) keepLaunches(list);
    }
  } catch {
    // The last list stays.
  }
  return kept;
}
