/**
 * Perps phase 5 in the page: turns each reading of a Hyperliquid account into alerts (orders filled, take-profit or stop-loss hit, a
 * position near liquidation) through the wallet's bell, which also puts them in the phone's notification shade in the app. What was already
 * told is kept in this browser per account and network, so the Perps page and the background check never tell the same thing twice.
 * Alerts arrive only while Aretia is open (in the app, also while it is in the background and Android lets it run); nothing is sent from a
 * server.
 */
import { perpAlerts, type PerpAlertState } from '../swings/perps/alerts.js';
import type { HlAccountClient, PerpAccount, PerpFill } from '../swings/perps/hyperliquid.js';
import { notify } from './walletNotifications.js';

const stateKey = (address: string, testnet: boolean): string => `aretia-perps-alerts:${testnet ? 'testnet' : 'mainnet'}:${address.trim().toLowerCase()}`;

function readState(key: string): PerpAlertState | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as PerpAlertState | null;
    return v && typeof v.lastFill === 'number' && Array.isArray(v.warned) ? { lastFill: v.lastFill, warned: v.warned.filter((w) => typeof w === 'string') } : null;
  } catch {
    return null;
  }
}

function writeState(key: string, s: PerpAlertState): void {
  try {
    localStorage.setItem(key, JSON.stringify(s));
  } catch {
    // Without storage the alerts still work for this visit; on the next one the history is taken as known again.
  }
}

/** Tells about what changed since the last reading of this account. */
export function deliverPerpAlerts(address: string, testnet: boolean, account: PerpAccount, fills: readonly PerpFill[], mids: Readonly<Record<string, number>> = {}): number {
  const key = stateKey(address, testnet);
  const { alerts, state } = perpAlerts(readState(key), account, fills, mids);
  writeState(key, state);
  alerts.forEach((a, i) => notify({ title: a.title, detail: a.detail, tone: a.tone }, { quiet: i > 0 }));
  return alerts.length;
}

/** How often the account is read for alerts while the Perps page is not open. */
export const BACKGROUND_CHECK_MS = 15_000;

/**
 * Reads the account every 15 seconds while Perps is not on screen (the page does its own reading while it is), so a fill or a liquidation risk
 * is told about from anywhere in the wallet. Returns a stop function.
 */
export function watchPerpsInBackground(o: { address: () => string | null; testnet: boolean; client: HlAccountClient; paused: () => boolean }): () => void {
  let busy = false;
  const tick = async (): Promise<void> => {
    const a = o.address();
    if (busy || !a || o.paused() || document.visibilityState === 'hidden') return;
    busy = true;
    try {
      const [acc, fills] = await Promise.all([o.client.account(a), o.client.fills(a)]);
      if (acc) deliverPerpAlerts(a, o.testnet, acc, fills);
    } catch {
      // A missed reading is caught up by the next one: fills are compared by time.
    } finally {
      busy = false;
    }
  };
  void tick();
  const id = setInterval(() => void tick(), BACKGROUND_CHECK_MS);
  return () => clearInterval(id);
}
