/**
 * Launch Box storage. The indexer and the API talk to `LaunchStore`; tests use a fake, production uses Cloudflare D1
 * (d1Store.ts). A table that does not exist yet (the migration has not been run) is reported as
 * `MissingTableError` so the page can say so instead of failing.
 */
import { type LaunchChain, type LaunchRecord, type ListingState } from './core.js';

export class MissingTableError extends Error {
  constructor() {
    super('The Launch Box tables have not been created yet, or are missing a column (d1-aretia/0006_launchbox.sql).');
  }
}

/** A token to store, with where it starts on the list (EVM tokens: listed; Solana: as its first read found it). */
export type NewLaunch = LaunchRecord & Partial<ListingState>;

export interface StoredLaunch extends LaunchRecord, ListingState {
  indexedAt: number;
  poolDex: string | null;
  poolAddress: string | null;
  poolUrl: string | null;
  poolSeenAt: number | null;
  curveAddress: string | null;
}

export interface CursorRow {
  chain: LaunchChain;
  cursor: string | null;
  updatedAt: number;
  stats: Record<string, unknown> | null;
}

export interface LaunchStore {
  getCursor(chain: LaunchChain): Promise<CursorRow | null>;
  cursors(): Promise<CursorRow[]>;
  setCursor(chain: LaunchChain, cursor: string | null, now: number, stats: Record<string, unknown> | null): Promise<void>;
  /** Inserts the tokens that are not stored yet; one that already exists is left exactly as it is. Returns how many were new. */
  insertNew(records: readonly NewLaunch[], now: number): Promise<number>;
  /** Which of these addresses are stored already. */
  existing(chain: LaunchChain, addresses: readonly string[]): Promise<Set<string>>;
  count(chain: LaunchChain): Promise<number>;
  /** Newest first, everything stored (pending and hidden too). */
  list(limit: number): Promise<StoredLaunch[]>;
  /** Newest first, only what the public list shows (core.ts `isPublicListing`): no pending, hidden or never-checked Solana token. */
  listPublic(limit: number): Promise<StoredLaunch[]>;
  /**
   * One page of a chain's tokens for the indexer's re-check, in key order after `afterKey`. `priority` keeps only the rows that most
   * need a look: pending, hidden, never checked, failing, or with nothing minted.
   */
  listForCheck(chain: LaunchChain, opts: { afterKey: string | null; limit: number; priority: boolean }): Promise<StoredLaunch[]>;
  /** Fills fields that were unknown (never overwrites a known value with null). */
  patch(chain: LaunchChain, address: string, fields: Partial<Pick<StoredLaunch, 'name' | 'symbol' | 'decimals' | 'supply' | 'creator' | 'createdAt' | 'tx' | 'poolDex' | 'poolAddress' | 'poolUrl' | 'poolSeenAt' | 'curveAddress'>>): Promise<void>;
  /** Writes a token's listing state as given (nulls included). Nothing is ever deleted: a hidden token keeps its row and its reason. */
  setListing(chain: LaunchChain, address: string, state: ListingState): Promise<void>;
}

interface Row {
  key: string;
  chain: LaunchChain;
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  supply: string | null;
  creator: string | null;
  created_at: number | null;
  tx: string | null;
  source: LaunchRecord['source'];
  indexed_at: number;
  pool_dex: string | null;
  pool_address: string | null;
  pool_url: string | null;
  pool_seen_at: number | null;
  curve_address: string | null;
  pending?: boolean | null;
  hidden_at?: number | null;
  hidden_reason?: string | null;
  fail_count?: number | null;
  checked_at?: number | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export const fromRow = (r: Row): StoredLaunch => ({
  chain: r.chain,
  address: r.address,
  name: r.name,
  symbol: r.symbol,
  decimals: num(r.decimals),
  supply: r.supply,
  creator: r.creator,
  createdAt: num(r.created_at),
  tx: r.tx,
  source: r.source,
  indexedAt: Number(r.indexed_at),
  poolDex: r.pool_dex,
  poolAddress: r.pool_address,
  poolUrl: r.pool_url,
  poolSeenAt: num(r.pool_seen_at),
  curveAddress: r.curve_address,
  pending: r.pending === true,
  hiddenAt: num(r.hidden_at),
  hiddenReason: r.hidden_reason ?? null,
  failCount: num(r.fail_count) ?? 0,
  checkedAt: num(r.checked_at),
});

