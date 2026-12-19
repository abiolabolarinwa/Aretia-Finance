/** The wallet's assets as Home lists them, shared with the top bar's Assets menu. */
export interface AssetLine {
  symbol: string;
  name: string;
  amount: string;
  value: number | null;
  icon: string | null;
  /** Where it is held: a network name, or "Perps". */
  where?: string;
  /** Where a tap goes: the token's chart (owner 2026-12-19), or the perps account. */
  href?: string;
  /** Gain or loss since it was bought, in percent, when Aretia knows what was paid (the Trades page's figures). */
  pnlPct?: number | null;
}

export const ASSETS_EVENT = 'aretia:assets';
let current: AssetLine[] | null = null;

export function publishAssets(list: AssetLine[] | null): void {
  current = list;
  window.dispatchEvent(new Event(ASSETS_EVENT));
}

export function currentAssets(): AssetLine[] | null {
  return current;
}

/**
 * One USDC line (owner 2026-12-16): every USDC, on any network and in the perps account, added into one row whose note says where it is,
 * largest first ("Perps $6.14 · BNB Chain $2.39 · Solana $0.01"). A single USDC line is left as it is. Pure.
 */
export function mergeUsdc(list: readonly AssetLine[], money: (n: number) => string): AssetLine[] {
  const usdc = list.filter((a) => a.symbol.toUpperCase() === 'USDC');
  if (usdc.length < 2) return [...list];
  const parts = [...usdc].sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const value = parts.reduce((t, a) => t + (a.value ?? 0), 0);
  const amount = parts.reduce((t, a) => t + (Number(String(a.amount).replace(/,/g, '')) || 0), 0);
  const note = parts.map((a) => `${a.where ?? a.name} ${a.value === null ? '—' : money(a.value)}`).join(' · ');
  const merged: AssetLine = { symbol: 'USDC', name: note, amount: amount.toLocaleString('en-US', { maximumFractionDigits: 2 }), value, icon: parts.find((a) => a.icon)?.icon ?? null, where: 'All networks' };
  return [merged, ...list.filter((a) => a.symbol.toUpperCase() !== 'USDC')];
}

/** Largest value first; unpriced last, by name. Pure. */
export function sortAssets(list: readonly AssetLine[]): AssetLine[] {
  return [...list].sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol));
}
