/**
 * Something arrived (owner 2026-12-16): whenever a token in the wallet rises since it was last seen on this device, a pop-up says
 * what came in. USDC that arrives also offers "Move to Perps". The first sighting of a wallet only notes its balances, so nothing
 * pops on sign-in.
 */
const KEY = 'aretia-received-seen-v1';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface Seen {
  /** A stable id for the token (its mint or chain:address). */
  id: string;
  symbol: string;
  amount: number;
  /** USD value of the whole balance, when priced. */
  value: number | null;
  icon: string | null;
}

export interface Arrival {
  id: string;
  symbol: string;
  amount: number;
  usd: number | null;
  icon: string | null;
}

/** Notes the wallet's balances now; returns what rose since last seen (none on the first sighting). Pure but for the store. */
export function noteArrivals(wallet: string, now: Seen[], store: Store | null): Arrival[] {
  if (!wallet || !store) return [];
  let all: Record<string, Record<string, number>> = {};
  try {
    const v = JSON.parse(store.getItem(KEY) ?? '{}') as unknown;
    if (v && typeof v === 'object') all = v as Record<string, Record<string, number>>;
  } catch {
    all = {};
  }
  const before = all[wallet];
  const next: Record<string, number> = {};
  for (const h of now) if (Number.isFinite(h.amount)) next[h.id] = (next[h.id] ?? 0) + h.amount;
  all[wallet] = next;
  try {
    store.setItem(KEY, JSON.stringify(all));
  } catch {
    // not kept
  }
  if (!before) return [];
  const out: Arrival[] = [];
  for (const h of now) {
    const was = before[h.id] ?? 0;
    const rise = next[h.id] - was;
    // A rounding wobble is not a receipt.
    if (!(rise > 0) || rise <= Math.max(was, next[h.id]) * 1e-9) continue;
    if (out.some((a) => a.id === h.id)) continue;
    const usd = h.value !== null && next[h.id] > 0 ? (h.value * rise) / next[h.id] : null;
    if (usd !== null && usd < 0.01) continue;
    out.push({ id: h.id, symbol: h.symbol, amount: rise, usd, icon: h.icon });
  }
  return out;
}

const fmt = (n: number): string => (n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : n.toPrecision(3));

/** Shows one pop-up per arrival; USDC offers Move to Perps. */
export function showArrivals(list: Arrival[]): void {
  if (!list.length) return;
  void Promise.all([import('./walletPopups'), import('./walletDeposit')]).then(([p, d]) => {
    for (const a of list.slice(0, 3)) {
      const usdc = a.symbol === 'USDC';
      p.showPop({
        tone: 'up',
        title: `You received ${fmt(a.amount)} ${a.symbol}`,
        detail: usdc ? 'Move it to Perps to start trading.' : a.usd !== null ? `About $${a.usd.toFixed(2)}` : 'Now in your wallet.',
        icon: a.icon,
        sticky: usdc,
        ms: 8000,
        buttons: usdc ? [{ label: 'Move to Perps', primary: true, run: d.moveToPerps }] : undefined,
      });
    }
  });
}
