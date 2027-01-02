/**
 * The page's read of the market intelligence endpoint (api/_swingsMarketIntel.ts). One request per network choice, kept for a minute; a failed
 * read gives what was kept, or nothing (and the cards then say "Insufficient market data", never a made-up figure). The last answer is also
 * kept on this device, so the cards are filled at once on the next visit, with their age, while a fresh answer is read.
 */
import type { IntelResult } from './compute.js';

export const INTEL_URL = '/api/swings-market?src=intel';
const TTL_MS = 60_000;
/** An answer the server marked old is asked for again this soon: a new one is being worked out. */
const OLD_TTL_MS = 15_000;
const DEVICE_KEY = 'aretia:market-intel:';
const DEVICE_MS = 6 * 3_600_000;
const kept = new Map<string, { at: number; result: IntelResult | null; running: Promise<IntelResult | null> | null; tried: boolean }>();

export function resetIntelClient(): void {
  kept.clear();
}

/** The answer if it has the shape the page draws, else null. */
export function validIntel(v: unknown): IntelResult | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Partial<IntelResult>;
  if (typeof r.asOf !== 'number' || !r.ammi || !r.arf || !r.adv || !r.confidence) return null;
  if (!r.arf.h24 || !r.arf.h6 || !r.arf.h1 || !r.arf.m5 || !Array.isArray(r.adv.venues)) return null;
  return r as IntelResult;
}

const isOld = (r: IntelResult): boolean => (r as IntelResult & { stale?: boolean }).stale === true;

function entryOf(chain: string): { at: number; result: IntelResult | null; running: Promise<IntelResult | null> | null; tried: boolean } {
  let e = kept.get(chain);
  if (!e) {
    e = { at: -Infinity, result: null, running: null, tried: false };
    try {
      const saved = validIntel(JSON.parse(localStorage.getItem(DEVICE_KEY + chain) ?? 'null'));
      if (saved && Date.now() - saved.asOf < DEVICE_MS) e.result = saved;
    } catch {
      // no storage, or an unreadable copy
    }
    kept.set(chain, e);
  }
  return e;
}

/** What is kept for this network choice now (null before the first read). */
export function intelNow(chain: string): IntelResult | null {
  return entryOf(chain).result;
}

/** True until the first read has ended: the cards say they are loading, not that there is too little data. */
export function intelLoading(chain: string): boolean {
  const e = entryOf(chain);
  return e.result === null && !e.tried;
}

export function fetchMarketIntel(chain: string, now: number, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<IntelResult | null> {
  const e = entryOf(chain);
  if (e.running) return e.running;
  if (now - e.at < TTL_MS) return Promise.resolve(e.result);
  const entry = e;
  entry.running = (async (): Promise<IntelResult | null> => {
    try {
      const res = await fetchImpl(`${INTEL_URL}${chain ? `&chain=${encodeURIComponent(chain)}` : ''}`, { headers: { accept: 'application/json' } });
      if (res.ok) {
        const got = validIntel(await res.json());
        if (got) {
          entry.result = got;
          entry.at = isOld(got) ? now - TTL_MS + OLD_TTL_MS : now;
          try {
            localStorage.setItem(DEVICE_KEY + chain, JSON.stringify(got));
          } catch {
            // no storage
          }
        }
      }
    } catch {
      // keep what was kept
    }
    entry.running = null;
    entry.tried = true;
    return entry.result;
  })();
  return entry.running;
}
