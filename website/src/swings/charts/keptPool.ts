import type { ChainId } from '../core/types.js';
import type { PoolFinder } from './dexscreener.js';
import type { PoolInfo } from './pool.js';

/**
 * A token's main pool, kept on this device (owner 2026-12-23: a token's chart must open in 2-3 seconds). Opening a token the phone has seen
 * before draws its chart at once from the kept pool instead of first waiting for the pool lookup; the lookup still runs behind it and keeps
 * the newest answer for next time. A "try again" (fresh) always asks.
 */
export const KEPT_POOLS_KEY = 'aretia-kept-pools-v1';
const MAX = 300;
const MAX_AGE_MS = 7 * 86_400_000;

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
type Kept = Record<string, { at: number; info: PoolInfo }>;

export class KeptPoolFinder implements PoolFinder {
  constructor(
    private readonly inner: PoolFinder,
    private readonly store: Store | null = typeof localStorage !== 'undefined' ? localStorage : null,
    private readonly now: () => number = Date.now,
  ) {}

  private read(): Kept {
    try {
      return (JSON.parse(this.store?.getItem(KEPT_POOLS_KEY) ?? '{}') as Kept) ?? {};
    } catch {
      return {};
    }
  }

  private keep(key: string, info: PoolInfo): void {
    try {
      const all = this.read();
      all[key] = { at: this.now(), info };
      const keys = Object.keys(all).sort((a, b) => all[b]!.at - all[a]!.at);
      for (const k of keys.slice(MAX)) delete all[k];
      this.store?.setItem(KEPT_POOLS_KEY, JSON.stringify(all));
    } catch {
      // storage full or blocked: nothing kept
    }
  }

  async find(chain: ChainId, address: string, signal?: AbortSignal, fresh = false): Promise<PoolInfo> {
    const key = `${chain}:${address}`;
    const hit = fresh ? undefined : this.read()[key];
    const ask = this.inner.find(chain, address, signal, fresh).then((info) => {
      this.keep(key, info);
      return info;
    });
    if (hit && this.now() - hit.at < MAX_AGE_MS && hit.info?.pool) {
      ask.catch(() => undefined);
      return hit.info;
    }
    return ask;
  }
}
