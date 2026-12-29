import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { D1LaunchStore, type D1Db } from './d1Store';
import { MissingTableError } from './store';

/** A real SQLite database with the real d1-aretia schema, behind the D1 binding interface. */
const migration = (name: string): string => readFileSync(join(__dirname, '..', '..', '..', 'd1-aretia', name), 'utf8');
function sqlite(schema = true, raw = new DatabaseSync(':memory:')): D1Db {
  if (schema) raw.exec(migration('0006_launchbox.sql'));
  const stmt = (sql: string, values: unknown[] = []) => ({
    bind: (...v: unknown[]) => stmt(sql, v.map((x) => (x === undefined ? null : x))),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(values as never[])),
  });
  return { prepare: (sql: string) => stmt(sql) };
}

const EVM = '0x' + 'ab'.repeat(20);
const SOL = 'So11111111111111111111111111111111111111112';
const evmToken = { chain: 'bnb' as const, address: EVM.toUpperCase().replace('0X', '0x'), name: 'Tree', symbol: 'TREE', decimals: 18, supply: '1000', creator: '0x1', createdAt: 100, tx: '0xt', source: 'factory' as const };
const solToken = { chain: 'solana' as const, address: SOL, name: 'Leaf', symbol: 'LEAF', decimals: 9, supply: null, creator: null, createdAt: 200, tx: null, source: 'solana-fee' as const, pending: true, hiddenAt: null, hiddenReason: null, failCount: 0, checkedAt: null };

describe('Launch Box on D1', () => {
  it('inserts once, never rewrites, and lists newest first', async () => {
    const s = new D1LaunchStore(sqlite());
    expect(await s.insertNew([evmToken, solToken], 1)).toBe(2);
    expect(await s.insertNew([{ ...evmToken, name: 'Changed' }], 2)).toBe(0);
    const all = await s.list(10);
    expect(all.map((t) => t.symbol)).toEqual(['LEAF', 'TREE']);
    expect(all[1]!.name).toBe('Tree');
    expect(all[1]!.address).toBe(EVM);
    expect(await s.count('bnb')).toBe(1);
    expect([...(await s.existing('bnb', [EVM.toUpperCase().replace('0X', '0x'), '0x' + 'cd'.repeat(20)]))]).toEqual([EVM]);
  });

  it('shows only public tokens, and setListing and patch change what they should', async () => {
    const s = new D1LaunchStore(sqlite());
    await s.insertNew([evmToken, solToken], 1);
    expect((await s.listPublic(10)).map((t) => t.symbol)).toEqual(['TREE']);
    expect((await s.listForCheck('solana', { afterKey: null, limit: 10, priority: true })).map((t) => t.symbol)).toEqual(['LEAF']);
    await s.setListing('solana', SOL, { pending: false, hiddenAt: null, hiddenReason: null, failCount: 0, checkedAt: 5 });
    await s.patch('solana', SOL, { supply: '42', poolDex: 'meteora', name: null as never });
    const pub = await s.listPublic(10);
    expect(pub.map((t) => t.symbol)).toEqual(['LEAF', 'TREE']);
    expect(pub[0]).toMatchObject({ supply: '42', poolDex: 'meteora', name: 'Leaf', pending: false, checkedAt: 5 });
  });

  it('keeps one cursor per chain with its stats', async () => {
    const s = new D1LaunchStore(sqlite());
    await s.setCursor('bnb', '10', 1, { indexed: 3 });
    await s.setCursor('bnb', '20', 2, null);
    expect(await s.getCursor('bnb')).toEqual({ chain: 'bnb', cursor: '20', updatedAt: 2, stats: null });
    expect(await s.cursors()).toHaveLength(1);
  });

  it('0009 keeps every stored token and cursor, and lets Base and Robinhood Chain in', async () => {
    const raw = new DatabaseSync(':memory:');
    const s = new D1LaunchStore(sqlite(true, raw));
    await s.insertNew([evmToken, solToken], 1);
    await s.setCursor('bnb', '10', 1, { indexed: 1 });
    await expect(s.setCursor('base', '1', 1, null)).rejects.toThrow();
    const before = await s.list(10);
    raw.exec(migration('0009_launchbox_base_robinhood.sql'));
    expect(await s.list(10)).toEqual(before);
    expect((await s.getCursor('bnb'))?.cursor).toBe('10');
    for (const chain of ['base', 'robinhood'] as const) {
      await s.setCursor(chain, '1', 1, null);
      expect(await s.insertNew([{ ...evmToken, chain }], 2)).toBe(1);
    }
    expect(await s.count('base')).toBe(1);
  });

  it('says when the migration has not been applied', async () => {
    await expect(new D1LaunchStore(sqlite(false)).cursors()).rejects.toBeInstanceOf(MissingTableError);
  });
});
