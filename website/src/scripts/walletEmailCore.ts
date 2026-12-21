/**
 * Email sign-in (Privy embedded wallets): the parts with no browser or network in them, so they can be tested on their own.
 * See walletEmail.ts for how they are used.
 */

import { evmRefusal, SignRefused } from '../swings/wallet/signGuard';

export const EMAIL_WALLET_NAME = 'Aretia';
export const EMAIL_WALLET_RDNS = 'com.aretiafinance.email';
/** Set while a Privy session may exist on this device, so a returning visitor's wallet is restored without loading Privy for everyone. */
export const EMAIL_SESSION_KEY = 'aretia-email-session';

/** A Privy app ID looks like a 25-character lowercase id (e.g. "clxxxxxxxxxxxxxxxxxxxxxxx"). Anything else means "not set up". */
export function isPrivyAppId(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z0-9]{20,40}$/.test(v.trim());
}

/** A plain check that an address could be an email: the server is the real judge. */
export function looksLikeEmail(v: string): boolean {
  const s = v.trim();
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

/** Codes are six digits; people paste them with spaces or dashes. */
export function cleanCode(v: string): string {
  return v.replace(/\D/g, '').slice(0, 6);
}

/** What to tell the person when Privy says no, in plain words. */
export function emailError(e: unknown): string {
  const m = String((e as { message?: unknown } | null)?.message ?? e ?? '').toLowerCase();
  if (/invalid.*code|code.*invalid|incorrect|expired/.test(m)) return 'That code did not work. Check it, or send a new one.';
  if (/too many|rate/.test(m)) return 'Too many tries. Wait a minute, then try again.';
  if (/origin|domain|not allowed/.test(m)) return 'Email sign-in is not set up for this address yet.';
  if (/network|fetch|failed to fetch|timeout/.test(m)) return 'Could not reach the sign-in service. Check your connection and try again.';
  return 'Email sign-in did not work. Please try again.';
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** Base58 to bytes (a Solana address to its public key). Throws on a character that is not base58. */
export function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error('not base58');
    let carry = v;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== '1') break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Privy returns a Solana signature as base64 or base58 depending on the path; both become bytes. */
export function signatureBytes(sig: string | Uint8Array): Uint8Array {
  if (sig instanceof Uint8Array) return sig;
  return /^[1-9A-HJ-NP-Za-km-z]+$/.test(sig) && !/[+/=]/.test(sig) && sig.length > 80 ? base58Decode(sig) : fromBase64(sig);
}

/** True for text a person could read. A transaction dressed up as a "message" always carries control bytes, and is not. */
export function isPlainText(bytes: Uint8Array): boolean {
  try {
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is being looked for
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return false;
  }
}

export interface Eip1193 {
  request(a: { method: string; params?: unknown }): Promise<unknown>;
  on?(ev: string, fn: (...a: unknown[]) => void): unknown;
  removeListener?(ev: string, fn: (...a: unknown[]) => void): unknown;
}

/**
 * The embedded wallet's provider, made to behave like an installed wallet: asking for accounts never prompts (signing in was the
 * prompt), and everything else goes to Privy.
 */
export function wrapEvmProvider(inner: Eip1193, address: string): Eip1193 {
  return {
    async request(a) {
      if (a.method === 'eth_requestAccounts' || a.method === 'eth_accounts') return [address];
      // It signs without a pop-up, so the few requests that hand over the wallet are refused here (signGuard.ts).
      const why = evmRefusal(a.method, a.params);
      if (why) throw new SignRefused(why);
      return inner.request(a);
    },
    on: (ev, fn) => inner.on?.(ev, fn),
    removeListener: (ev, fn) => inner.removeListener?.(ev, fn),
  };
}
