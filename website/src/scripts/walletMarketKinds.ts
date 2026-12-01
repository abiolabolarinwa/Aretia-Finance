/**
 * Tokens · Perps · Stocks: the switch beside the network name on Markets (and at the top of Perpetual Market). Tokens and Stocks are lists on
 * Markets; Perps is the Perpetual Market page (Hyperliquid). Choosing Stocks from the Perps page is carried to Markets through this tab's
 * session storage.
 */
export type MarketAsset = 'tokens' | 'perps' | 'stocks';

const ASSET_KEY = 'aretia-market-asset';

export const ASSETS: readonly { id: MarketAsset; label: string; tip: string }[] = [
  { id: 'tokens', label: 'Tokens', tip: 'Coins and tokens on every network' },
  { id: 'perps', label: 'Perps', tip: 'Perpetual futures on Hyperliquid: long or short with leverage' },
  { id: 'stocks', label: 'Stocks', tip: 'Tokenised shares and funds (xStocks, Ondo), trading around the clock' },
];

/** Asks Markets to open on a list (Tokens or Stocks) the next time it is shown. */
export function requestAsset(a: Exclude<MarketAsset, 'perps'>): void {
  try {
    sessionStorage.setItem(ASSET_KEY, a);
  } catch {
    // Without storage Markets opens on Tokens.
  }
}

/** The list asked for by `requestAsset`, once (it is cleared as it is read). */
export function takeRequestedAsset(): Exclude<MarketAsset, 'perps'> | null {
  try {
    const v = sessionStorage.getItem(ASSET_KEY);
    sessionStorage.removeItem(ASSET_KEY);
    return v === 'tokens' || v === 'stocks' ? v : null;
  } catch {
    return null;
  }
}

/**
 * The switch. `pick` gets Tokens or Stocks (the caller shows that list); Perps goes to the Perpetual Market page. Choosing Tokens or Stocks
 * from the Perps page goes to Markets with that list.
 */
export function assetSwitch(active: MarketAsset, pick?: (a: Exclude<MarketAsset, 'perps'>) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'wapp-asset';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Market');
  for (const a of ASSETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wapp-asset__btn';
    b.textContent = a.label;
    b.title = a.tip;
    b.setAttribute('aria-pressed', String(a.id === active));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (a.id === active) return;
      if (a.id === 'perps') {
        location.hash = '#/perps';
        return;
      }
      if (pick) pick(a.id);
      else {
        requestAsset(a.id);
        location.hash = '#/swings';
      }
    });
    box.append(b);
  }
  return box;
}
