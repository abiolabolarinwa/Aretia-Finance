/**
 * The three tokens named beside Discover's filters on computers: the biggest riser, the most traded and the newest. Pure.
 * They are picked by a fixed rule from the rows the list already holds, never paid for. Left out: rows with little liquidity or trade,
 * wrapped or staked coins and dollar coins (always the most traded, and no news), rises over 500% (nearly always a broken price or a pump), and tokenised shares, which are not offered in every country.
 */
import { WRAPPED_NATIVE } from '../dex/entries.js';
import { STOCKS } from './stocks.js';
import type { MarketRow } from './types.js';

export const MOVER_RULE = { minLiquidityUsd: 50_000, minVolume24hUsd: 25_000, minTrades24h: 100, maxRisePct: 500, newMinLiquidityUsd: 5_000, newMaxAgeMs: 24 * 3_600_000 };

/** The big coins and their wrapped and staked forms: WETH, wstETH, hSOL, cbBTC... */
const PLAIN = /(ETH|SOL|BTC|BNB|POL|MATIC)$|^BTCB$/i;
const DOLLAR = /USD|^DAI$|^EURC$/i;
const WRAPPED = new Set<string>(Object.values(WRAPPED_NATIVE));
const STOCK = new Set(STOCKS.map((s) => `${s.chain}:${s.address.toLowerCase()}`));

export type MoverKind = 'gainer' | 'traded' | 'new';
export interface Mover { kind: MoverKind; row: MarketRow }

const newsworthy = (r: MarketRow): boolean =>
  r.priceUsd !== null && r.chain !== 'robinhood' && !PLAIN.test(r.symbol) && !DOLLAR.test(r.symbol) && !WRAPPED.has(r.address.toLowerCase()) && !STOCK.has(`${r.chain}:${r.address.toLowerCase()}`);

const best = (rows: readonly MarketRow[], score: (r: MarketRow) => number): MarketRow | null => rows.reduce<MarketRow | null>((a, r) => (a === null || score(r) > score(a) ? r : a), null);

/** Up to three movers, each a different token; a kind with no fitting row is left out. */
export function pickMovers(rows: readonly MarketRow[]): Mover[] {
  const ok = rows.filter(newsworthy);
  const busy = ok.filter((r) => (r.liquidityUsd ?? 0) >= MOVER_RULE.minLiquidityUsd && (r.volume24hUsd ?? 0) >= MOVER_RULE.minVolume24hUsd && (r.txns24h ?? 0) >= MOVER_RULE.minTrades24h);
  const out: Mover[] = [];
  const add = (kind: MoverKind, from: readonly MarketRow[], score: (r: MarketRow) => number): void => {
    const row = best(from.filter((r) => !out.some((m) => m.row.chain === r.chain && m.row.address === r.address)), score);
    if (row) out.push({ kind, row });
  };
  add('gainer', busy.filter((r) => (r.change.h24 ?? 0) > 0 && (r.change.h24 ?? 0) <= MOVER_RULE.maxRisePct), (r) => r.change.h24 ?? 0);
  add('traded', busy, (r) => r.volume24hUsd ?? 0);
  add('new', ok.filter((r) => r.ageMs !== null && r.ageMs <= MOVER_RULE.newMaxAgeMs && (r.liquidityUsd ?? 0) >= MOVER_RULE.newMinLiquidityUsd), (r) => -(r.ageMs ?? 0));
  return out;
}
