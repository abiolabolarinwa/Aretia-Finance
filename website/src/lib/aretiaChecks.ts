/**
 * The tokens that carry the Aretia check, as given by the owner on the owner admin page (api/_tokenChecks.ts). Read once per page from
 * /api/swings-checks (cached at the edge), kept in this browser for a few minutes so the check is there at once on the next visit, and
 * announced with the `aretia:checks` event so lists already drawn can show it.
 *
 *   loadAretiaChecks();                       // start reading (safe to call many times)
 *   aretiaCheckedAt('solana', mint);          // the time the check was given, or null
 *   onAretiaChecks(() => redraw());           // when the list arrives or changes
 */
export const CHECKS_EVENT = 'aretia:checks';
const STORE_KEY = 'aretia-checks-v1';
const KEEP_MS = 10 * 60_000;

const keyOf = (chain: string, address: string): string => `${chain}:${chain === 'solana' ? address.trim() : address.trim().toLowerCase()}`;

let checks = new Map<string, number>();
let loading: Promise<void> | null = null;

function fromList(list: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(list)) return out;
  for (const c of list as { chain?: unknown; address?: unknown; at?: unknown }[]) {
    if (typeof c?.chain === 'string' && typeof c.address === 'string' && typeof c.at === 'number') out.set(keyOf(c.chain, c.address), c.at);
  }
  return out;
}

function readKept(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const v = raw ? (JSON.parse(raw) as { at?: number; checks?: unknown }) : null;
    if (v && typeof v.at === 'number' && Date.now() - v.at <= KEEP_MS) checks = fromList(v.checks);
  } catch {
    // nothing kept, or storage blocked
  }
}

/** Starts reading the list (once per page). Never throws: a failed read leaves the checks as they were. */
export function loadAretiaChecks(fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<void> {
  if (loading) return loading;
  if (typeof window !== 'undefined') readKept();
  loading = (async () => {
    try {
      const res = await fetchImpl('/api/swings-checks');
      if (!res.ok) return;
      const body = (await res.json()) as { checks?: unknown };
      const next = fromList(body.checks);
      const changed = next.size !== checks.size || [...next].some(([k, at]) => checks.get(k) !== at);
      checks = next;
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ at: Date.now(), checks: body.checks }));
      } catch {
        // not kept
      }
      if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHECKS_EVENT));
    } catch {
      // the list could not be read now; the next page load tries again
    }
  })();
  return loading;
}

/** When the owner gave this token the check, or null when it does not carry one. */
export function aretiaCheckedAt(chain: string, address: string): number | null {
  if (typeof window !== 'undefined' && !loading) void loadAretiaChecks();
  return checks.get(keyOf(chain, address)) ?? null;
}

/** Runs `fn` whenever the list arrives or changes. Returns a function that stops it. */
export function onAretiaChecks(fn: () => void): () => void {
  window.addEventListener(CHECKS_EVENT, fn);
  return () => window.removeEventListener(CHECKS_EVENT, fn);
}

/** For tests: replaces the list. */
export function setAretiaChecksForTest(list: { chain: string; address: string; at: number }[]): void {
  checks = fromList(list);
  loading = Promise.resolve();
}
