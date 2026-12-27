import { describe, expect, it } from 'vitest';
import type { IndexPool } from './market.js';
import { NEW_TOKEN_GAP_MS, NEW_TOKEN_SEEN_MS, newTokenKey, pickNewToken } from './newTokens.js';

const NOW = 1_800_000_000_000;
const pool = (over: Partial<IndexPool> = {}): IndexPool => ({ key: 'solana:p', chain: 'solana', address: 'p', base: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', quoteDecimals: 9, createdAt: NOW - 5 * 60_000, liquidityUsd: 80_000, quoteUsd: 100, reserveBase: 1, reserveQuote: 1, symbol: 'AAA', ...over });
const row = (over: Partial<IndexPool> = {}, firstSeenAt: number | null = NOW - 5 * 60_000) => ({ pool: pool(over), firstSeenAt });

describe('the new token a phone hears about', () => {
  it('is the one with the most liquidity, and links to its chart', () => {
    const p = pickNewToken([row(), row({ base: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'BBB', liquidityUsd: 200_000 })], new Set(), null, NOW);
    expect(p?.message.title).toBe('New token: BBB');
    expect(p?.message.url).toBe('/wallet/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(p?.message.body).toContain('5 min ago on Solana');
  });
  it('is never too small, nameless, already sent, or an old token with a new pool', () => {
    expect(pickNewToken([row({ liquidityUsd: 49_999 })], new Set(), null, NOW)).toBeNull();
    expect(pickNewToken([row({ symbol: ' ' })], new Set(), null, NOW)).toBeNull();
    expect(pickNewToken([row()], new Set([newTokenKey('solana', pool().base)]), null, NOW)).toBeNull();
    expect(pickNewToken([row({}, NOW - NEW_TOKEN_SEEN_MS - 1)], new Set(), null, NOW)).toBeNull();
    expect(pickNewToken([row({}, null)], new Set(), null, NOW)).toBeNull();
  });
  it('comes at most once every few hours', () => {
    expect(pickNewToken([row()], new Set(), NOW - NEW_TOKEN_GAP_MS + 1, NOW)).toBeNull();
    expect(pickNewToken([row()], new Set(), NOW - NEW_TOKEN_GAP_MS, NOW)).not.toBeNull();
  });
});
