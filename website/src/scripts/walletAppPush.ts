/**
 * Phone notifications in the Android (and later iPhone) app, through the app's own push plugin (@capacitor/push-notifications and
 * Firebase). The web view cannot receive browser push, so the app asks the phone for a Firebase registration token; the alerts card
 * gives it to the server for this wallet. A notification tapped opens the page it links to; one that arrives while the app is open is
 * shown in the bell (with its sound) instead.
 */
import { isNativeApp } from '../lib/nativeApp';
import { notify, SHOW_MARKET_EVENT } from './walletNotifications';
import { createToaster } from './walletToast';
import { hasShade, liqWatch, toShade } from './walletShade';

interface Listener {
  remove(): Promise<void> | void;
}
interface PushPlugin {
  checkPermissions?(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  unregister?(): Promise<void>;
  createChannel?(c: { id: string; name: string; description?: string; importance?: number; visibility?: number; vibration?: boolean }): Promise<void>;
  addListener(event: 'registration', fn: (t: { value: string }) => void): Promise<Listener> | Listener;
  addListener(event: 'registrationError', fn: (e: { error: string }) => void): Promise<Listener> | Listener;
  addListener(event: 'pushNotificationReceived', fn: (n: { title?: string; body?: string; data?: Record<string, string> }) => void): Promise<Listener> | Listener;
  addListener(event: 'pushNotificationActionPerformed', fn: (a: { notification: { data?: Record<string, string> } }) => void): Promise<Listener> | Listener;
}

/** The Android notification channel Aretia's alerts use (the server names it in each message). */
export const ALERT_CHANNEL = 'alerts';

const plugin = (): PushPlugin | null => (isNativeApp() ? (window as unknown as { Capacitor?: { Plugins?: { PushNotifications?: PushPlugin } } }).Capacitor?.Plugins?.PushNotifications ?? null : null);

/** Whether this is the app with its push plugin (an older app build has no plugin). */
export const canRegisterPhone = (): boolean => plugin() !== null;

/** What the person has said about notifications ("granted", "prompt" when never asked, "denied"...), or null when it cannot be read. */
export async function phonePermission(): Promise<string | null> {
  try {
    return (await Promise.resolve(plugin()?.checkPermissions?.()))?.receive ?? null;
  } catch {
    return null;
  }
}

/** Only a path on this site is opened from a notification. Pure. */
export function safeAlertPath(url: unknown): string | null {
  return typeof url === 'string' && /^\/[A-Za-z0-9/_#.:-]{0,200}$/.test(url) && !url.startsWith('//') ? url : null;
}

/** Asks the phone for permission and a registration token. Throws a plain message when it cannot. */
export async function registerPhone(timeoutMs = 20_000): Promise<string> {
  const p = plugin();
  if (!p) throw new Error('Update the Aretia app to turn on phone alerts.');
  const perm = await Promise.resolve(p.requestPermissions());
  if (perm?.receive !== 'granted') throw new Error('Allow notifications for Aretia in your phone settings, then try again.');
  try {
    await Promise.resolve(p.createChannel?.({ id: ALERT_CHANNEL, name: 'Price alerts', description: 'Moves in your watchlist and the tokens you bought', importance: 4, visibility: 1, vibration: true }));
  } catch {
    // the phone's default channel is used instead
  }
  const handles: Listener[] = [];
  const done = (): void => handles.forEach((h) => void Promise.resolve(h.remove()).catch(() => undefined));
  return new Promise<string>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      done();
      reject(new Error('The phone did not answer. Check your connection and try again.'));
    }, timeoutMs);
    void Promise.resolve(p.addListener('registration', (t) => {
      window.clearTimeout(timer);
      done();
      resolve(t.value);
    })).then((h) => handles.push(h));
    void Promise.resolve(p.addListener('registrationError', () => {
      window.clearTimeout(timer);
      done();
      reject(new Error('This phone could not be registered for alerts. Try again in a moment.'));
    })).then((h) => handles.push(h));
    void Promise.resolve(p.register()).catch(() => {
      window.clearTimeout(timer);
      done();
      reject(new Error('This phone could not be registered for alerts.'));
    });
  });
}

/**
 * The token an alert's link is about (`/wallet/<chain>/<address>` or `/token#/<chain>/<address>`), or null. Pure.
 */
export function tokenFromAlertPath(path: string | null): { chain: string; address: string } | null {
  const m = path ? /^\/(?:wallet\/|token#\/)([a-z]+)\/([A-Za-z0-9]{20,64})$/.exec(path) : null;
  return m ? { chain: m[1]!, address: m[2]! } : null;
}

/** Opens what a tapped notification links to; shows one that arrives while the app is open in the bell. */
export function initAppPushTaps(): void {
  const p = plugin();
  if (!p) return;
  try {
    void Promise.resolve(p.addListener('pushNotificationActionPerformed', (a) => {
      const path = safeAlertPath(a?.notification?.data?.url);
      if (path) window.location.href = path;
    })).catch(() => undefined);
    let toaster: ReturnType<typeof createToaster> | null = null;
    void Promise.resolve(p.addListener('pushNotificationReceived', (n) => {
      if (!n?.title) return;
      if (n.data?.kind === 'liquidation') {
        // The open app watches the position itself, live, and gives its own warning (walletPopups.ts). When it is not watching, because the
        // wallet has not reconnected yet, this one is shown: a warning must never be lost.
        if (Date.now() - liqWatch.at < 20_000) return;
        const coin = /^\/wallet#\/perps\/([A-Za-z0-9:_-]{1,32})$/.exec(n.data.url ?? '')?.[1];
        notify({ title: n.title.slice(0, 120), detail: (n.body ?? '').slice(0, 240), tone: 'down' }, { bellOnly: true });
        toShade({ title: n.title, body: n.body ?? '', ...(coin ? { liqCoin: coin } : {}) });
        return;
      }
      const title = n.title.slice(0, 120);
      const detail = (n.body ?? '').slice(0, 240);
      const tone = /▲/.test(title) ? 'up' : /▼/.test(title) ? 'down' : 'info';
      const path = safeAlertPath(n.data?.url);
      const at = tokenFromAlertPath(path);
      // The alert's title starts with the token's symbol ("BONK ▲ +12.0%", "BONK reached $1").
      const symbol = title.split(/\s|:/)[0] || 'Token';
      const token = at ? { ...at, symbol, name: symbol } : undefined;
      notify({ title, detail, tone, ...(token ? { token } : {}) });
      // notify() has put it in the phone's own notifications, with the Aretia mark: that is the one the owner wants, and the only one
      // (2026-12-21). Only an older app build that cannot do that shows a card inside the app instead.
      if (hasShade()) return;
      const open = token ? () => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { ...token, icon: null } })) : path ? () => (window.location.href = path) : undefined;
      (toaster ??= createToaster()).show({ title, detail, tone, ...(open ? { onTap: open } : {}) });
    })).catch(() => undefined);
  } catch {
    // no taps handled; notifications still arrive
  }
}
