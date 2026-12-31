/**
 * Tells Aretia that this device is signed in with email or Google, so the account's other phones hear about a new one ("New device signed
 * in", api/_signinAlerts.ts). The device is known by a random code kept here; no name, email or address is sent. Never blocks a sign-in.
 */
import { DEVICE_READY_EVENT, phoneToken } from './walletDeviceAlerts';

const NOTIFY = '/api/swings-notify';
const DEVICE = 'aretia-device-id';
/** Set by a sign-in made by hand, until the server has heard of it: a page closed too soon, or a failed request, is tried again. */
const FRESH = 'aretia-signin-fresh';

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
    // storage blocked
  }
};
let own: string | null = null;
export function deviceId(): string {
  const kept = get(DEVICE) ?? own;
  if (kept && /^[0-9a-f]{32}$/.test(kept)) return kept;
  own = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  put(DEVICE, own);
  return own;
}

type Access = () => Promise<string | null>;
const post = (body: unknown): Promise<Response> => fetch(NOTIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true });

let access: Access | null = null;
let listening = false;
let freshNow = false;
let chain: Promise<void> = Promise.resolve();
/** One at a time and in order, so a note about the phone cannot overtake the sign-in itself. */
function tell(tries = 3): Promise<void> {
  return (chain = chain.then(async () => {
    for (let i = 0; i < tries && access; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 5_000 * i));
      try {
        const token = await access?.();
        if (!token) return;
        const res = await post({ op: 'signin-seen', access: token, device: deviceId(), fresh: freshNow || get(FRESH) !== null, phone: phoneToken() ?? undefined });
        if (res.ok) {
          freshNow = false;
          put(FRESH, null);
          return;
        }
        if (res.status < 500) return;
      } catch {
        // offline: tried again
      }
    }
  }));
}

/** This device is signed in. `fresh`: the person has just done it by hand. */
export function signedInHere(getAccess: Access, fresh: boolean): Promise<void> {
  access = getAccess;
  if (fresh) {
    freshNow = true;
    put(FRESH, '1');
  }
  if (!listening) {
    listening = true;
    // The phone's alerts were turned on (or linked to a wallet) after the sign-in: from now on it can hear about other devices.
    window.addEventListener(DEVICE_READY_EVENT, () => void tell());
  }
  return tell();
}

/** This phone is signing out of the account: it stops hearing about it. Waits a moment at most. */
export async function signedOutHere(getAccess: Access): Promise<void> {
  access = null;
  freshNow = false;
  put(FRESH, null);
  const phone = phoneToken();
  if (!phone) return;
  const go = async (): Promise<void> => {
    const token = await getAccess();
    if (token) await post({ op: 'signin-out', access: token, phone });
  };
  await Promise.race([go().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))]);
}
