/**
 * Whether Perps (Hyperliquid) shows in the menu: always on a build made with PUBLIC_PERPS_ENABLED=1, otherwise only on a device where the
 * Labs switch in Settings is on. Kept apart from walletPerps.ts so the menu does not load the Perps code to ask.
 */
export const PERPS_LAB_KEY = 'aretia-labs-perps';

export function perpsListed(): boolean {
  if (import.meta.env.PUBLIC_PERPS_ENABLED === '1') return true;
  try {
    return localStorage.getItem(PERPS_LAB_KEY) === '1';
  } catch {
    return false;
  }
}

/** Labs: Perps on Hyperliquid's test network, with trading (play money). Kept on this device. */
export const PERPS_TESTNET_KEY = 'aretia-labs-perps-testnet';

export function perpsTestnet(): boolean {
  try {
    return localStorage.getItem(PERPS_TESTNET_KEY) === '1';
  } catch {
    return false;
  }
}

/** Aretia's builder settings for real-money trading (phase 4), from the build. Null until the owner has set them. */
export function builderConfig(): { address: `0x${string}`; feePct: number } | null {
  const a = String(import.meta.env.PUBLIC_PERPS_BUILDER ?? '').trim();
  const pct = Number(import.meta.env.PUBLIC_PERPS_BUILDER_FEE_PCT ?? '0.08');
  if (!/^0x[0-9a-fA-F]{40}$/.test(a) || !(pct > 0) || pct > 0.1) return null;
  return { address: a.toLowerCase() as `0x${string}`, feePct: pct };
}

/**
 * Where an order may go: 'testnet' while the Labs test-network switch is on; 'mainnet' only on a build made with PUBLIC_PERPS_MAINNET=1
 * and Aretia's builder address set, and, while PUBLIC_PERPS_ALLOWLIST lists addresses, only for those; otherwise 'off' (prices and the
 * account still show, nothing can be signed).
 */
export function tradingMode(account: string | null): 'testnet' | 'mainnet' | 'off' {
  if (perpsTestnet()) return 'testnet';
  if (import.meta.env.PUBLIC_PERPS_MAINNET !== '1' || !builderConfig()) return 'off';
  const allow = String(import.meta.env.PUBLIC_PERPS_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length > 0 && (!account || !allow.includes(account.toLowerCase()))) return 'off';
  return 'mainnet';
}

/** Margin per order allowed during early access on mainnet (phase 4), in dollars; null = no cap. */
export function mainnetCapUsd(): number | null {
  const v = Number(import.meta.env.PUBLIC_PERPS_CAP_USD ?? '100');
  return v > 0 ? v : null;
}

/** Where a pasted Hyperliquid address to follow is kept on this device. */
export const SAVED_ADDRESS_KEY = 'aretia-perps-address';
/** The perps account the server watches for liquidation while the app is closed (walletDeviceAlerts.ts). */
export const WATCHED_ADDRESS_KEY = 'aretia-perps-watched';

/** The Hyperliquid account Perps follows: the connected Ethereum-style wallet, else an address pasted on the Perps page. */
export function perpsAddress(evmAccount: string | null): string | null {
  const ok = (a: string | null): a is string => !!a && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
  if (ok(evmAccount)) return evmAccount;
  try {
    const v = localStorage.getItem(SAVED_ADDRESS_KEY);
    return ok(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Forgets this device's perps account: the remembered address, its cached figures and the device's trading keys. Called on every
 * sign-out and wallet disconnect, whether or not the Perps page was opened in this visit (its own listener only exists once it is).
 */
export function forgetPerpsAccount(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k === SAVED_ADDRESS_KEY || k === WATCHED_ADDRESS_KEY || k.startsWith('aretia-perps-agent:') || k.startsWith('aretia:perps-acct:'))) localStorage.removeItem(k);
    }
  } catch {
    // storage blocked: nothing kept to forget
  }
}

if (typeof window !== 'undefined') window.addEventListener('aretia:disconnect-evm', forgetPerpsAccount);
