/** The wallet's assets as Home lists them, shared with the top bar's Assets menu. */
export interface AssetLine {
  symbol: string;
  name: string;
  amount: string;
  value: number | null;
  icon: string | null;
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

/** Largest value first; unpriced last, by name. Pure. */
export function sortAssets(list: readonly AssetLine[]): AssetLine[] {
  return [...list].sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol));
}
