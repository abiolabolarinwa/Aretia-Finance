/**
 * Launch Box storage on Cloudflare D1 (binding ARETIA_DB, schema in d1-aretia/0006_launchbox.sql). Same behaviour as the old
 * Supabase store: a stored token is never rewritten by an insert, patch only fills known values, nothing is deleted. Every value is a
 * bound parameter. A missing table is reported as MissingTableError so the page can say the migration has not been applied.
 */
import { LISTED, tokenKey, type LaunchChain, type ListingState } from './core.js';
import { fromRow, MissingTableError, type CursorRow, type LaunchStore, type NewLaunch, type StoredLaunch } from './store.js';

/** The part of Cloudflare's D1 binding this store uses. */
export interface D1Db {
  prepare(sql: string): { bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results: T[] }>; run(): Promise<unknown> } };
}

/** The public list rule (core.ts `isPublicListing`). */
const PUBLIC_WHERE = "pending = 0 and hidden_at is null and (chain <> 'solana' or checked_at is not null)";
const PRIORITY_WHERE = "(pending = 1 or hidden_at is not null or checked_at is null or fail_count > 0 or supply is null or supply = '0')";
const ORDER_NEWEST = 'order by created_at is null, created_at desc, indexed_at desc';
const COLUMN: Record<string, string> = { name: 'name', symbol: 'symbol', decimals: 'decimals', supply: 'supply', creator: 'creator', createdAt: 'created_at', tx: 'tx', poolDex: 'pool_dex', poolAddress: 'pool_address', poolUrl: 'pool_url', poolSeenAt: 'pool_seen_at', curveAddress: 'curve_address' };
const clamp = (n: number): number => Math.max(1, Math.min(1000, Math.floor(n)));
const norm = (chain: LaunchChain, address: string): string => (chain === 'solana' ? address : address.toLowerCase());

type Raw = Record<string, unknown>;
const toStored = (r: Raw): StoredLaunch => fromRow({ ...r, pending: r.pending === 1 || r.pending === true } as unknown as Parameters<typeof fromRow>[0]);
const parseStats = (s: unknown): Record<string, unknown> | null => {
  if (typeof s !== 'string' || !s) return null;
  try {
    const v = JSON.parse(s) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export class D1LaunchStore implements LaunchStore {
  constructor(private readonly db: D1Db) {}

  private async all<T = Raw>(sql: string, ...values: unknown[]): Promise<T[]> {
    try {
      return (await this.db.prepare(sql).bind(...values).all<T>()).results;
    } catch (e) {
      if (/no such table|no such column/i.test(e instanceof Error ? e.message : String(e))) throw new MissingTableError();
      throw e;
    }
  }
  private async run(sql: string, ...values: unknown[]): Promise<void> {
    try {
      await this.db.prepare(sql).bind(...values).run();
    } catch (e) {
      if (/no such table|no such column/i.test(e instanceof Error ? e.message : String(e))) throw new MissingTableError();
      throw e;
    }
  }

  async getCursor(chain: LaunchChain): Promise<CursorRow | null> {
    const r = (await this.all('select chain, cursor, updated_at, stats from launchbox_cursors where chain = ? limit 1', chain))[0];
    return r ? { chain: r.chain as LaunchChain, cursor: (r.cursor as string | null) ?? null, updatedAt: Number(r.updated_at), stats: parseStats(r.stats) } : null;
  }

  async cursors(): Promise<CursorRow[]> {
    const rows = await this.all('select chain, cursor, updated_at, stats from launchbox_cursors');
    return rows.map((r) => ({ chain: r.chain as LaunchChain, cursor: (r.cursor as string | null) ?? null, updatedAt: Number(r.updated_at), stats: parseStats(r.stats) }));
  }

  async setCursor(chain: LaunchChain, cursor: string | null, now: number, stats: Record<string, unknown> | null): Promise<void> {
    await this.run(
      'insert into launchbox_cursors (chain, cursor, updated_at, stats) values (?, ?, ?, ?) on conflict (chain) do update set cursor = excluded.cursor, updated_at = excluded.updated_at, stats = excluded.stats',
      chain, cursor, now, stats ? JSON.stringify(stats) : null,
    );
  }

  async insertNew(records: readonly NewLaunch[], now: number): Promise<number> {
    let added = 0;
    for (const r of records) {
      const l = { ...LISTED, ...r };
      // `on conflict do nothing`: a token already stored is never rewritten, so a repeated or overlapping run adds nothing twice.
      const out = await this.all(
        `insert into launchbox_tokens (key, chain, address, name, symbol, decimals, supply, creator, created_at, tx, source, indexed_at, pending, hidden_at, hidden_reason, fail_count, checked_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing returning key`,
        tokenKey(r.chain, r.address), r.chain, norm(r.chain, r.address), r.name, r.symbol, r.decimals, r.supply, r.creator, r.createdAt, r.tx, r.source, now,
        l.pending ? 1 : 0, l.hiddenAt, l.hiddenReason, l.failCount, l.checkedAt,
      );
      added += out.length;
    }
    return added;
  }

  async existing(chain: LaunchChain, addresses: readonly string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (let i = 0; i < addresses.length; i += 50) {
      const part = addresses.slice(i, i + 50).map((a) => norm(chain, a));
      if (part.length === 0) continue;
      const rows = await this.all<{ address: string }>(`select address from launchbox_tokens where chain = ? and address in (${part.map(() => '?').join(',')})`, chain, ...part);
      for (const r of rows) found.add(r.address);
    }
    return found;
  }

  async count(chain: LaunchChain): Promise<number> {
    const r = (await this.all<{ n: number }>('select count(*) as n from launchbox_tokens where chain = ?', chain))[0];
    return Number(r?.n ?? 0);
  }

  async list(limit: number): Promise<StoredLaunch[]> {
    return (await this.all(`select * from launchbox_tokens ${ORDER_NEWEST} limit ?`, clamp(limit))).map(toStored);
  }

  async listPublic(limit: number): Promise<StoredLaunch[]> {
    return (await this.all(`select * from launchbox_tokens where ${PUBLIC_WHERE} ${ORDER_NEWEST} limit ?`, clamp(limit))).map(toStored);
  }

  async listForCheck(chain: LaunchChain, opts: { afterKey: string | null; limit: number; priority: boolean }): Promise<StoredLaunch[]> {
    const where = ['chain = ?', ...(opts.afterKey ? ['key > ?'] : []), ...(opts.priority ? [PRIORITY_WHERE] : [])].join(' and ');
    const values: unknown[] = [chain, ...(opts.afterKey ? [opts.afterKey] : []), clamp(opts.limit)];
    return (await this.all(`select * from launchbox_tokens where ${where} order by key asc limit ?`, ...values)).map(toStored);
  }

  async patch(chain: LaunchChain, address: string, fields: Parameters<LaunchStore['patch']>[2]): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(fields)) {
      const col = COLUMN[k];
      if (v === undefined || v === null || !col) continue;
      sets.push(`${col} = ?`);
      values.push(v);
    }
    if (sets.length === 0) return;
    await this.run(`update launchbox_tokens set ${sets.join(', ')} where key = ?`, ...values, tokenKey(chain, address));
  }

  async setListing(chain: LaunchChain, address: string, state: ListingState): Promise<void> {
    await this.run(
      'update launchbox_tokens set pending = ?, hidden_at = ?, hidden_reason = ?, fail_count = ?, checked_at = ? where key = ?',
      state.pending ? 1 : 0, state.hiddenAt, state.hiddenReason, state.failCount, state.checkedAt, tokenKey(chain, address),
    );
  }
}
