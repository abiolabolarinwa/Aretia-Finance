/**
 * Junk tokens (review 2026-12-17): with "Hide risky tokens" on, lists also leave out tokens that announce themselves as fakes ("SCAM",
 * "rug", "honeypot" in the name or symbol) and thin pools showing an impossible day (up more than 1,000% on under $50,000 of liquidity),
 * which are almost always a fresh pool priced against nothing. Pure.
 */
import type { MarketRow } from './types.js';

const WORDS = /\b(scam|rug|rugpull|honeypot|test ?token|do not buy|dont buy)\b/i;
/** Up more than this (in percent) in a day... */
export const JUNK_RISE_PCT = 1000;
/** ...on less than this much liquidity (USD) is not a real move. */
export const JUNK_MAX_LIQUIDITY = 50_000;

export function looksJunk(r: Pick<MarketRow, 'symbol' | 'name' | 'change' | 'liquidityUsd'>): boolean {
  if (WORDS.test(`${r.symbol} ${r.name}`) || /scam/i.test(r.symbol)) return true;
  const day = r.change?.h24 ?? null;
  return day !== null && day > JUNK_RISE_PCT && (r.liquidityUsd === null || r.liquidityUsd < JUNK_MAX_LIQUIDITY);
}
