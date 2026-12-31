/**
 * The phone app turns its own alerts on (owner 2026-12-27): having Aretia on the phone is enough to get notifications while it is closed,
 * with no wallet and no sign-in. On the first start the phone asks once whether Aretia may notify; after a yes, the phone's Firebase
 * registration and its watchlist go to the server, whose scheduled check sends the alerts. Turned off in Settings, it stays off.
 */
import { FAVOURITES_EVENT, FavouriteStore } from '../swings/account/favourites.js';
import { MAX_DEVICE_FAVOURITES } from '../swings/notify/device.js';
import { WATCHED_ADDRESS_KEY } from './walletPerpsFlag';
import { LIQ_POP_KEY, popOn } from './walletPopups';
import { canRegisterPhone, phonePermission, registerPhone } from './walletAppPush';

const NOTIFY = '/api/swings-notify';
const CHANNELS = 'aretia-push-channel-v1';
const OFF = 'aretia-phone-alerts-off';
/** Set while the phone registers and cleared after: an app build without its Firebase file closes at that moment, and must not do so at every start. */
const TRYING = 'aretia-phone-registering';
const SENT = 'aretia-phone-alerts-sent';
const RESEND_MS = 24 * 3_600_000;

const get = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string | null): void => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    // storage blocked: asked again next time
  }
};

/** The note that this phone's own channel is on, beside the wallets' channels (walletAlerts.ts); it also stops the app repeating what the server sends. */
export function markDevice(id: number | null): void {
  let all: Record<string, number> = {};
  try {
    all = JSON.parse(get(CHANNELS) ?? '{}') as Record<string, number>;
  } catch {
    // start again
  }
  if (id === null) delete all.device;
  else all.device = id;
  put(CHANNELS, JSON.stringify(all));
}
export function deviceAlertsOn(): boolean {
  try {
    return typeof (JSON.parse(get(CHANNELS) ?? '{}') as Record<string, number>).device === 'number';
  } catch {
    return false;
  }
}
/** Remembered when alerts are switched off here, so the app does not switch them on again by itself. */
export const setPhoneAlertsOff = (off: boolean): void => put(OFF, off ? '1' : null);

async function post(body: unknown): Promise<{ id?: number; linked?: boolean; message?: string }> {
  const res = await fetch(NOTIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as { id?: number; linked?: boolean; message?: string };
  if (!res.ok) throw new Error(out.message ?? 'Phone alerts could not be turned on. Try again in a moment.');
  return out;
}

const watchlist = (): { chain: string; address: string; symbol: string }[] =>
  new FavouriteStore(typeof localStorage === 'undefined' ? null : localStorage).list().slice(0, MAX_DEVICE_FAVOURITES).map((f) => ({ chain: f.chain, address: f.address, symbol: f.symbol }));

let token: string | null = null;
/** Fired when the server knows this phone. */
export const DEVICE_READY_EVENT = 'aretia:device-ready';
let known = false;
/** This phone's notification address once the server knows it, else null. */
export const phoneToken = (): string | null => (known ? token : null);
const ready = (): void => {
  known = true;
  window.dispatchEvent(new Event(DEVICE_READY_EVENT));
};
let followed: () => string | null = () => null;

/**
 * The perps account the server should warn about, or null. A wallet that has not reconnected yet is not a wallet that was signed out: the
 * last account stays watched until the person signs out (forgetPerpsAccount clears it) or turns liquidation warnings off.
 */
export function perpsToWatch(now: string | null, kept: string | null, on: boolean): string | null {
  return on ? (now ?? kept)?.toLowerCase() ?? null : null;
}

/** Tells the server again at the next check, whatever was sent before (this phone has just been linked to a wallet, or unlinked). */
export const resendDevice = (): void => put(SENT, null);

async function send(force: boolean): Promise<void> {
  if (!token) return;
  const favourites = watchlist();
  const seen = followed();
  if (seen) put(WATCHED_ADDRESS_KEY, seen);
  const perps = perpsToWatch(seen, get(WATCHED_ADDRESS_KEY), popOn(LIQ_POP_KEY));
  const what = `${token.slice(-24)}|${favourites.map((f) => `${f.chain}:${f.address}`).join(',')}|${perps ?? ''}`;
  const last = get(SENT);
  const cut = last?.indexOf('|') ?? -1;
  if (!force && last && cut > 0 && Date.now() - Number(last.slice(0, cut)) < RESEND_MS && last.slice(cut + 1) === what) {
    if (!known) ready();
    return;
  }
  const r = await post({ op: 'device-subscribe', token, favourites, perps });
  // A phone already linked to a wallet keeps that wallet's alerts and settings; it is not told everything twice.
  markDevice(r.linked ? null : (r.id ?? null));
  put(SENT, `${Date.now()}|${what}`);
  ready();
}

/** Turns this phone's alerts on. `force` is a press of the button: it asks again and always tells the server. */
export async function turnOnDevice(force = true): Promise<void> {
  put(TRYING, '1');
  try {
    token = await registerPhone();
  } finally {
    put(TRYING, null);
  }
  await send(force);
  if (force) setPhoneAlertsOff(false);
}

export async function turnOffDevice(): Promise<void> {
  // Off is remembered first, so a failed request cannot leave the app switching itself on again.
  setPhoneAlertsOff(true);
  token ??= await registerPhone();
  await post({ op: 'device-unsubscribe', token });
  markDevice(null);
  put(SENT, null);
  known = false;
}

/** Whether the app may register this phone by itself: never against a "no", an off switch, or after a start that closed the app. Pure. */
export function mayAutoRegister(s: { off: boolean; trying: boolean; permission: string | null }): boolean {
  return !s.off && !s.trying && (s.permission === 'granted' || s.permission === 'prompt');
}

/** Called once when the app starts. `perps` gives the perps account being followed, or null. */
export async function initDeviceAlerts(o: { perps?: () => string | null } = {}): Promise<void> {
  if (!canRegisterPhone()) return;
  if (o.perps) followed = o.perps;
  // A wallet connected, signed out, or the warnings switched: noticed here. Nothing is sent while nothing has changed.
  let waitUntil = 0;
  setInterval(() => {
    if (get(OFF) !== null || Date.now() < waitUntil) return;
    // One at a time, and a minute's rest after a failure.
    waitUntil = Date.now() + 60_000;
    void send(false).then(() => (waitUntil = 0), () => undefined);
  }, 10_000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener(FAVOURITES_EVENT, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (get(OFF) === null) void send(false).catch(() => undefined);
    }, 3_000);
  });
  if (!mayAutoRegister({ off: get(OFF) !== null, trying: get(TRYING) !== null, permission: await phonePermission() })) return;
  await turnOnDevice(false).catch(() => undefined);
}
