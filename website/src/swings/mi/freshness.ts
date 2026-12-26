/**
 * How up to date Aretia's index is on each network (owner 2026-12-26, "index freshness checks" and the status page).
 * An exchange's own state ('ok') only says its last run worked; it can still be hours behind the chain. This turns each exchange's
 * blocks-behind into time behind, using the network's block time, and gives one plain verdict per network.
 */

/** Seconds per block, near enough to turn "blocks behind" into time. Solana is read by finalized transactions, not by block. */
export const BLOCK_SECONDS: Record<string, number> = { ethereum: 12, base: 2, polygon: 2, bnb: 0.75, robinhood: 1, solana: 0.4 };

/** Up to 2 minutes behind is live; up to 30 minutes is delayed; more, or nothing updated for 15 minutes, is down. */
export const LIVE_BEHIND_S = 120;
export const DOWN_BEHIND_S = 30 * 60;
export const STALE_MS = 15 * 60_000;

export type NetworkState = 'live' | 'delayed' | 'down';

export interface DexRow {
  chain: string;
  state: string;
  lagBlocks: number | null;
  lastSuccessAt: string | null;
}

export interface NetworkFreshness {
  id: string;
  state: NetworkState;
  /** The furthest any running exchange on this network is behind, in seconds. */
  behindSeconds: number;
  /** The most recent successful read on this network, ISO time, or null. */
  lastUpdate: string | null;
  exchanges: number;
  /** Exchanges that are behind, failing or not updating. */
  lagging: number;
}

/** One verdict per network. Exchanges switched off or never started are left out. Pure. */
export function networkFreshness(dexes: readonly DexRow[], now: number): NetworkFreshness[] {
  const byChain = new Map<string, DexRow[]>();
  for (const d of dexes) {
    if (d.state === 'disabled' || d.state === 'not-running') continue;
    const list = byChain.get(d.chain) ?? [];
    list.push(d);
    byChain.set(d.chain, list);
  }
  return [...byChain].map(([id, rows]) => {
    const secs = BLOCK_SECONDS[id] ?? 2;
    let behind = 0;
    let last = 0;
    let lagging = 0;
    let fresh = 0;
    for (const r of rows) {
      const at = r.lastSuccessAt ? Date.parse(r.lastSuccessAt) : 0;
      const b = Math.round((r.lagBlocks ?? 0) * secs);
      behind = Math.max(behind, b);
      last = Math.max(last, at);
      const ok = r.state === 'ok' && now - at < STALE_MS;
      if (ok) fresh++;
      if (!ok || b > LIVE_BEHIND_S) lagging++;
    }
    const state: NetworkState = fresh === 0 || behind > DOWN_BEHIND_S ? 'down' : lagging > 0 ? 'delayed' : 'live';
    return { id, state, behindSeconds: behind, lastUpdate: last ? new Date(last).toISOString() : null, exchanges: rows.length, lagging };
  });
}
