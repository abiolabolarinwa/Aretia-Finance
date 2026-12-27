/**
 * The app: every Aretia alert also goes to the phone's notification shade (swipe down from the top of the screen), not only into the
 * app's bell and pop-ups. Alerts the server sends already land there while the app is closed; this covers the rest: alerts that arrive
 * while the app is open, and the alerts the app works out itself (a favourite's price moving, a price order reached). Tapping one opens
 * the token. It uses the app's local-notifications plugin, never asks for permission by itself (the alerts card does that), and does
 * nothing on the website or in an older app build without the plugin.
 */
import { isNativeApp } from '../lib/nativeApp';

interface LocalNotificationsPlugin {
  checkPermissions(): Promise<{ display: string }>;
  createChannel?(c: { id: string; name: string; description?: string; importance?: number; visibility?: number; vibration?: boolean }): Promise<void>;
  schedule(o: { notifications: { id: number; title: string; body: string; channelId?: string; extra?: Record<string, string>; group?: string; actionTypeId?: string }[] }): Promise<unknown>;
  registerActionTypes?(o: { types: { id: string; actions: { id: string; title: string; foreground?: boolean }[] }[] }): Promise<void>;
  addListener(event: 'localNotificationActionPerformed', fn: (a: { actionId?: string; notification: { extra?: Record<string, string> } }) => void): Promise<unknown> | unknown;
}

/** The Android channel Aretia's alerts use (the same one the server's messages name). */
const CHANNEL = 'alerts';
/** Buttons on a perps liquidation warning: Add to position and Close position (owner 2026-12-23). */
const LIQ_ACTIONS = 'aretia-liq';
/** Fired when a liquidation warning in the phone's notifications is tapped or one of its buttons pressed; walletPopups.ts opens the position. */
export const LIQ_ACTION_EVENT = 'aretia:liq-action';

/** When the open app last read the followed perps account (walletPopups.ts): while that is recent, it warns about liquidation itself. */
export const liqWatch = { at: 0 };

/** What a liquidation notification's tap or button asks for, or null. Pure. */
export function liqAction(actionId: string | undefined, extra: Record<string, string> | undefined): { coin: string; act: 'adjust' | 'close' | 'open' } | null {
  const coin = extra?.liqCoin;
  if (typeof coin !== 'string' || !/^[A-Za-z0-9:_.-]{1,40}$/.test(coin)) return null;
  return { coin, act: actionId === 'liq-add' ? 'adjust' : actionId === 'liq-close' ? 'close' : 'open' };
}

const plugin = (): LocalNotificationsPlugin | null =>
  isNativeApp() ? ((window as unknown as { Capacitor?: { Plugins?: { LocalNotifications?: LocalNotificationsPlugin } } }).Capacitor?.Plugins?.LocalNotifications ?? null) : null;

/** A notification id the phone will accept (a positive 31-bit number), different each time. Pure apart from the inputs. */
export function shadeId(now: number, seq: number): number {
  return ((Math.floor(now / 1000) % 1_000_000) * 1000 + (seq % 1000)) % 2_147_483_647 || 1;
}

/** Where tapping the notification goes: the token's page in the app, or nothing. Pure. */
export function shadePath(token?: { chain: string; address: string } | null): string | null {
  if (!token || !/^[a-z]+$/.test(token.chain) || !/^[A-Za-z0-9]{20,64}$/.test(token.address)) return null;
  return `/wallet/${token.chain}/${token.address}`;
}

/** Whether alerts can go to the phone's own notifications here (the app, with the plugin). */
export const hasShade = (): boolean => plugin() !== null;

/**
 * Whether Aretia's server already sends this phone its price moves ("This phone" is on in the alerts card, walletAlerts.ts). The app then
 * leaves moves it works out itself to the bell: the same move would show twice.
 */
export function serverAlertsHere(raw: string | null = readChannels()): boolean {
  try {
    return Object.keys(JSON.parse(raw ?? '{}') as Record<string, number>).length > 0;
  } catch {
    return false;
  }
}
function readChannels(): string | null {
  try {
    return localStorage.getItem('aretia-push-channel-v1');
  } catch {
    return null;
  }
}

let seq = 0;
let ready: Promise<boolean> | null = null;

function prepare(p: LocalNotificationsPlugin): Promise<boolean> {
  // Only a yes is kept: a no is asked again next time, so allowing notifications later (in the alerts card or the phone's
  // settings) works at once, without closing the app.
  ready ??= (async () => {
    try {
      const perm = await Promise.resolve(p.checkPermissions());
      if (perm?.display !== 'granted') {
        ready = null;
        return false;
      }
      await Promise.resolve(p.registerActionTypes?.({ types: [{ id: LIQ_ACTIONS, actions: [{ id: 'liq-add', title: 'Add to position', foreground: true }, { id: 'liq-close', title: 'Close position', foreground: true }] }] })).catch(() => undefined);
      await Promise.resolve(p.createChannel?.({ id: CHANNEL, name: 'Price alerts', description: 'Price moves and alerts for the tokens you follow', importance: 4, visibility: 1, vibration: true })).catch(() => undefined);
      return true;
    } catch {
      ready = null;
      return false;
    }
  })();
  return ready;
}

/** Puts one alert in the phone's notification shade. Quietly does nothing where it cannot. */
export function toShade(n: { title: string; body?: string; token?: { chain: string; address: string } | null; liqCoin?: string }): void {
  const p = plugin();
  if (!p) return;
  void prepare(p).then((ok) => {
    if (!ok) return;
    const url = shadePath(n.token);
    seq++;
    return Promise.resolve(
      p.schedule({ notifications: [{ id: shadeId(Date.now(), seq), title: n.title.slice(0, 120), body: (n.body ?? '').slice(0, 240), channelId: CHANNEL, group: 'aretia-alerts', ...(n.liqCoin ? { extra: { liqCoin: n.liqCoin }, actionTypeId: LIQ_ACTIONS } : url ? { extra: { url } } : {}) }] }),
    ).catch(() => undefined);
  });
}

/** A tapped notification from the shade opens the token it is about. Called once when the app starts. */
export function initShadeTaps(): void {
  const p = plugin();
  if (!p) return;
  try {
    void Promise.resolve(
      p.addListener('localNotificationActionPerformed', (a) => {
        const liq = liqAction(a?.actionId, a?.notification?.extra);
        if (liq) {
          // The Perps pop-ups script opens it; it is loaded later than this, so load it first.
          void import('./walletPopups').then(() => window.dispatchEvent(new CustomEvent(LIQ_ACTION_EVENT, { detail: liq }))).catch(() => undefined);
          return;
        }
        const url = a?.notification?.extra?.url;
        if (typeof url === 'string' && /^\/wallet\/[a-z]+\/[A-Za-z0-9]{20,64}$/.test(url)) window.location.href = url;
      }),
    ).catch(() => undefined);
  } catch {
    // no taps handled; the notifications still show
  }
}
