import { describe, expect, it } from 'vitest';
import { chainConfig } from '../chains.js';
import { SOLANA_SPECS } from '../dexes.js';
import { DEFAULT_RULES } from '../lifecycle.js';
import { InMemoryMiStore } from '../store.js';
import type { MiPool } from '../types.js';
import { deepenWatchedHistory, type SolDeps } from './engine.js';

const NOW = 1_800_000_000_000;
const spec = SOLANA_SPECS.find((s) => s.id === 'pumpswap-solana')!;
const SIG = (n: number): string => String(n).padStart(4, '1') + 'A'.repeat(84);
const pool = (over: Partial<MiPool> = {}): MiPool =>
  ({ key: 'solana:P1', chain: 'solana', address: 'P1', adapterId: spec.id, state: 'active', paused: false, quoteVault: 'QuoteVault111', baseVault: 'BaseVault1111', lastTradeAt: NOW, base: 'B', quote: 'Q', baseDecimals: 6, quoteDecimals: 9, historyDone: false, ...over }) as MiPool;

function deps(pages: { signature: string; blockTime: number }[][], asked: Record<string, unknown>[]): SolDeps {
  let i = 0;
  return {
    spec,
    chain: chainConfig('solana', {}),
    rpc: (async (method: string, params: unknown[]) => {
      if (method === 'getSignaturesForAddress') {
        asked.push((params[1] ?? {}) as Record<string, unknown>);
        return pages[i++] ?? [];
      }
      return null;
    }) as unknown as SolDeps['rpc'],
    store: new InMemoryMiStore(),
    rules: DEFAULT_RULES,
    now: () => NOW,
  };
}

describe('loading a watched Solana pool\'s past trades', () => {
  it('carries on from the oldest signature of the last page', async () => {
    const asked: Record<string, unknown>[] = [];
    const recent = Math.floor(NOW / 1000) - 2 * 3600; // past the grace for transactions a node does not return
    const d = deps([[{ signature: SIG(1), blockTime: recent }, { signature: SIG(2), blockTime: recent }], [{ signature: SIG(3), blockTime: recent }]], asked);
    await deepenWatchedHistory(d, [pool()], { budgetMs: 10_000, pageSize: 2 });
    await deepenWatchedHistory(d, [pool()], { budgetMs: 10_000, pageSize: 2 });
    expect(asked[0]!.before).toBeUndefined();
    expect(asked[1]!.before).toBe(SIG(2));
  });
  it('reads a pool marked complete at its creation (its trades before it was on screen were never kept)', async () => {
    const asked: Record<string, unknown>[] = [];
    const r = await deepenWatchedHistory(deps([], asked), [pool({ historyDone: true })], { budgetMs: 10_000 });
    expect(r.pools).toBe(1);
  });
  it('stops when the page reaches the hours asked for', async () => {
    const asked: Record<string, unknown>[] = [];
    const old = Math.floor(NOW / 1000) - 25 * 3600;
    const d = deps([[{ signature: SIG(1), blockTime: old }, { signature: SIG(2), blockTime: old }]], asked);
    const r = await deepenWatchedHistory(d, [pool()], { budgetMs: 10_000, pageSize: 2, hours: 24 });
    expect(r.completed).toBe(1);
  });
  it('leaves pools whose history is complete', async () => {
    const asked: Record<string, unknown>[] = [];
    const d = deps([], asked);
    await d.store.setCheckpoint({ adapterId: `${spec.id}|hist|P1`, block: -1, blockHash: '', updatedAt: NOW });
    const r = await deepenWatchedHistory(d, [pool({ historyDone: true })], { budgetMs: 10_000 });
    expect(r.pools).toBe(0);
    expect(asked).toHaveLength(0);
  });
});

describe('following a busy pool', () => {
  it('reads back past a full page to where the last read stopped, so swaps in between are not skipped', async () => {
    const { followPool } = await import('./engine.js');
    const asked: Record<string, unknown>[] = [];
    const pages = [[{ signature: SIG(1), blockTime: 1 }, { signature: SIG(2), blockTime: 1 }], [{ signature: SIG(3), blockTime: 1 }]];
    const d = deps(pages, asked);
    await d.store.setCheckpoint({ adapterId: `${spec.id}|P1`, block: 1, blockHash: SIG(9), updatedAt: NOW });
    await followPool({ ...d, swapSigs: 2 }, pool(), (await import('./engine.js')).emptyReport(spec.id));
    expect(asked).toHaveLength(2);
    expect(asked[1]!.before).toBe(SIG(2));
    expect(asked[1]!.until).toBe(SIG(9));
  });
});

describe('the quick pass over a watched pool\'s past', () => {
  it('keeps the first, last and evenly spaced signatures of each minute, and skips failed ones', async () => {
    const { minuteSample } = await import('./engine.js');
    const t = 1_799_999_940;
    const minute = Array.from({ length: 10 }, (_, k) => ({ signature: SIG(k), blockTime: t + 50 - k }));
    const other = [{ signature: SIG(20), blockTime: t - 60 }, { signature: SIG(21), blockTime: t - 61, err: { x: 1 } }];
    const got = minuteSample([...minute, ...other], 3).map((s) => s.signature);
    expect(got).toEqual([SIG(0), SIG(5), SIG(9), SIG(20)]);
  });
  it('walks back page after page within its budget and finishes at the hours asked for', async () => {
    const { sketchWatchedHistory } = await import('./engine.js');
    const asked: Record<string, unknown>[] = [];
    const s = Math.floor(NOW / 1000);
    const d = deps([[{ signature: SIG(1), blockTime: s - 3600 }, { signature: SIG(2), blockTime: s - 7200 }], [{ signature: SIG(3), blockTime: s - 10 * 3600 }, { signature: SIG(4), blockTime: s - 30 * 3600 }]], asked);
    const r = await sketchWatchedHistory(d, [pool()], { budgetMs: 10_000, pageSize: 2, hours: 24 });
    expect(r.pages).toBe(2);
    expect(r.completed).toBe(1);
    expect(asked[1]!.before).toBe(SIG(2));
    const again = await sketchWatchedHistory(d, [pool()], { budgetMs: 10_000, pageSize: 2, hours: 24 });
    expect(again.pools).toBe(0);
  });
});

describe('spreading the reads of one page', () => {
  it('keeps the newest and oldest and spaces the rest evenly', async () => {
    const { spread } = await import('./engine.js');
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(spread([1, 2], 40)).toEqual([1, 2]);
  });
});
