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
