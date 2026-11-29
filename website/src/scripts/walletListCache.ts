/**
 * Every Markets list the page loads is kept on this device (the phone, in the app), so a list opened before shows at once on the
 * next visit, even offline or while the market service is busy, and is then replaced by the fresh one. Each token is stored once,
 * however many lists it is in (a list keeps only the tokens' keys), which keeps the store small enough for many lists. The oldest
 * lists and tokens drop off beyond the limits below (about 1.5 MB at most; a token row is about 800 characters).
 */
import type { StorageLike } from '../swings/history.js';
import type { MarketRow } from '../swings/market/types.js';

const STORE_KEY = 'aretia-market-lists-v2';
const OLD_KEY = 'aretia-market-lists-v1';
/** Lists kept (each network, window, kind and page is one list). */
export const KEEP_VIEWS = 30;
/** Tokens kept per list. */
export const KEEP_ROWS = 200;
/** Tokens kept in all. */
export const KEEP_TOKENS = 1500;
/** A list older than this is no longer shown. */
export const KEEP_MS = 7 * 24 * 3_600_000;

export interface SavedList {
  at: number;
  rows: MarketRow[];
}

interface Store {
  lists: Record<string, { at: number; keys: string[] }>;
  tokens: Record<string, { at: number; row: MarketRow }>;
}

export const listKey = (q: { kind: string; chain: string; window: string; page: number }): string => `${q.kind}|${q.chain}|${q.window}|${q.page}`;
const tokenKey = (r: Pick<MarketRow, 'chain' | 'address' | 'pool'>): string => `${r.chain}:${r.address}:${r.pool ?? ''}`;

function readStore(storage: StorageLike | null): Store {
  const empty: Store = { lists: {}, tokens: {} };
  try {
    const raw = storage?.getItem(STORE_KEY);
    const v = (raw ? JSON.parse(raw) : null) as Partial<Store> | null;
    if (!v || typeof v !== 'object' || !v.lists || !v.tokens || typeof v.lists !== 'object' || typeof v.tokens !== 'object') return empty;
    const out: Store = { lists: {}, tokens: {} };
    for (const [k, l] of Object.entries(v.lists)) if (l && typeof l.at === 'number' && Array.isArray(l.keys)) out.lists[k] = { at: l.at, keys: l.keys.filter((x): x is string => typeof x === 'string') };
    for (const [k, e] of Object.entries(v.tokens)) if (e && typeof e.at === 'number' && e.row && typeof e.row === 'object') out.tokens[k] = { at: e.at, row: e.row };
    return out;
  } catch {
    return empty;
  }
}

function writeStore(storage: StorageLike | null, s: Store): void {
  try {
    storage?.setItem(STORE_KEY, JSON.stringify(s));
    (storage as { removeItem?: (k: string) => void } | null)?.removeItem?.(OLD_KEY);
  } catch {
    // Full or blocked: keep the newer half and try once more, so a full store never stops saving altogether.
    try {
      const lists = Object.entries(s.lists).sort((a, b) => b[1].at - a[1].at).slice(0, Math.ceil(KEEP_VIEWS / 2));
      storage?.setItem(STORE_KEY, JSON.stringify(prune({ lists: Object.fromEntries(lists), tokens: s.tokens }, KEEP_TOKENS / 2)));
    } catch {
      // the list simply is not kept
    }
  }
}

/** Drops tokens no list refers to, then the oldest tokens beyond `max`. */
function prune(s: Store, max = KEEP_TOKENS): Store {
  const used = new Set(Object.values(s.lists).flatMap((l) => l.keys));
  const kept = Object.entries(s.tokens).filter(([k]) => used.has(k)).sort((a, b) => b[1].at - a[1].at).slice(0, max);
  return { lists: s.lists, tokens: Object.fromEntries(kept) };
}

/** Keeps `rows` as this list, and every token in it. The oldest lists drop off beyond KEEP_VIEWS. */
export function saveList(storage: StorageLike | null, key: string, rows: readonly MarketRow[], now: number): void {
  if (rows.length === 0) return;
  const s = readStore(storage);
  const keys: string[] = [];
  for (const row of rows.slice(0, KEEP_ROWS)) {
    const k = tokenKey(row);
    s.tokens[k] = { at: now, row };
    keys.push(k);
  }
  s.lists[key] = { at: now, keys };
  s.lists = Object.fromEntries(Object.entries(s.lists).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP_VIEWS));
  writeStore(storage, prune(s));
}

/** This list as last loaded, or null when there is none or it is too old. */
export function readList(storage: StorageLike | null, key: string, now: number): SavedList | null {
  const s = readStore(storage);
  const hit = s.lists[key];
  if (!hit || now - hit.at > KEEP_MS) return null;
  const rows = hit.keys.map((k) => s.tokens[k]?.row).filter((r): r is MarketRow => r !== undefined);
  return rows.length > 0 ? { at: hit.at, rows } : null;
}

/** A token as last loaded in any list, or null. */
export function savedToken(storage: StorageLike | null, chain: string, address: string): MarketRow | null {
  let best: { at: number; row: MarketRow } | null = null;
  for (const [k, e] of Object.entries(readStore(storage).tokens)) if (k.startsWith(`${chain}:${address}:`) && (!best || e.at > best.at)) best = e;
  return best?.row ?? null;
}

/** Asks the browser (or the app's web view) to keep this site's storage instead of clearing it when space runs low. */
export function askToKeepStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    // not supported: storage is still kept in the usual way
  }
}

/** How long ago, in words: "just now", "5 min ago", "2 h ago". */
export function ago(at: number, now: number): string {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** Seconds to wait before the next try after `failures` failures in a row: 8, 15, 30, then every 60. */
export function retryDelayMs(failures: number): number {
  return [8_000, 15_000, 30_000][failures] ?? 60_000;
}
