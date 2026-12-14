/**
 * The page's side of /api/profile (api/_profiles.ts): sign in with a wallet (a free message, never a transaction), choose a username,
 * link another wallet, and find people to send a gift to. The session is kept in local storage for its seven days.
 */
import { loginMessage, type WalletFamily } from '../swings/account/loginMessage.js';
import type { Signer } from '../swings/account/client.js';

export interface ProfileWallet {
  network: WalletFamily;
  address: string;
}
export interface Profile {
  username: string | null;
  displayName: string | null;
  wallets: ProfileWallet[];
  createdAt?: number;
  /** When the username may next be changed, or null when it can be changed now. */
  usernameChangeAfter?: number | null;
}
export interface FoundProfile extends Profile {
  /** True for the person searching. */
  self: boolean;
}
export interface ProfileSession {
  token: string;
  expiresAt: number;
  network: WalletFamily;
  address: string;
  profile: Profile;
}
interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem?(k: string): void;
}

const API = '/api/profile';
const KEY = 'aretia-profile-session-v1';
/** Fired when the saved profile session changes (signed in, username set, logged out). */
export const PROFILE_EVENT = 'aretia-profile-changed';

/** The @username saved on this device for exactly this wallet address, without loading anything. */
export function usernameOn(address: string | null): string | null {
  if (!address) return null;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null') as { address?: string; profile?: { username?: string | null; wallets?: { address?: string }[] } } | null;
    const eq = (a: string | undefined): boolean => !!a && (a === address || (address.startsWith('0x') && a.toLowerCase() === address.toLowerCase()));
    // The username belongs to every wallet on the profile, not only the one that signed in; remembered per wallet on this device.
    const same = eq(s?.address) || (s?.profile?.wallets ?? []).some((w) => eq(w.address));
    const memo = 'aretia-username-of';
    const known = JSON.parse(localStorage.getItem(memo) || '{}') as Record<string, string>;
    const k = address.startsWith('0x') ? address.toLowerCase() : address;
    const name = same ? (s!.profile?.username ?? null) : null;
    if (name && known[k] !== name) {
      known[k] = name;
      localStorage.setItem(memo, JSON.stringify(known));
    }
    return name ?? known[k] ?? null;
  } catch {
    return null;
  }
}

export interface ProfileFavourite {
  kind: 'token' | 'perp';
  chain: string;
  address: string;
  symbol: string;
  name: string;
  icon: string | null;
  addedAt: number;
}

export class ProfileError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly after: number | null = null) {
    super(message);
  }
}

export class ProfileClient {
  constructor(
    private readonly storage: Store | null,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
    private readonly domain: () => string = () => location.host,
  ) {}

  saved(): ProfileSession | null {
    try {
      const raw = this.storage?.getItem(KEY);
      const s = raw ? (JSON.parse(raw) as ProfileSession) : null;
      return s && typeof s.token === 'string' && s.expiresAt > this.now() ? s : null;
    } catch {
      return null;
    }
  }

  forget(): void {
    try {
      if (this.storage?.removeItem) this.storage.removeItem(KEY);
      else this.storage?.setItem(KEY, '');
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(PROFILE_EVENT));
    } catch {
      // nothing saved
    }
  }

  private remember(s: ProfileSession): void {
    try {
      this.storage?.setItem(KEY, JSON.stringify(s));
      // The username is remembered for this wallet at once (it outlives signing out), so it is never asked for again here.
      if (s.profile.username && this.storage === (globalThis as { localStorage?: unknown }).localStorage) usernameOn(s.address);
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(PROFILE_EVENT));
    } catch {
      // not remembered: signs in again next time
    }
  }

  private async post<T>(payload: Record<string, unknown>, token?: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(API, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(payload) });
    } catch {
      throw new ProfileError('Aretia could not be reached. Check your connection and try again.', 0, 'network');
    }
    const body = (await res.json().catch(() => null)) as (T & { message?: string; error?: string; after?: number }) | null;
    if (res.status === 401 && token) this.forget();
    if (!res.ok || !body) throw new ProfileError(body?.message ?? 'Profiles are not available right now. Try again.', res.status, body?.error ?? null, typeof body?.after === 'number' ? body.after : null);
    return body;
  }

  /**
   * Signs in with a wallet. With `link` and a saved session, the wallet is added to the signed-in profile instead (so one person can
   * receive gifts on Solana and on Ethereum-style chains under one username).
   */
  async signIn(signer: Signer, link = false): Promise<ProfileSession & { created: boolean; linked: boolean }> {
    const current = link ? this.saved() : null;
    const issued = await this.post<{ nonce?: string }>({ op: 'nonce' });
    if (typeof issued.nonce !== 'string' || !/^[0-9a-f]{16,64}$/.test(issued.nonce)) throw new ProfileError('Signing in is not available right now. Try again.', 502, null);
    const message = loginMessage({ purpose: 'profile', family: signer.family, address: signer.address, domain: this.domain(), issuedAt: this.now(), nonce: issued.nonce });
    const signature = await signer.sign(message);
    const r = await this.post<ProfileSession & { created: boolean; linked: boolean }>({ op: 'login', message, signature }, current?.token);
    // Linking keeps the session of the wallet first signed in with.
    const session: ProfileSession = current && r.linked ? { ...current, profile: r.profile } : { token: r.token, expiresAt: r.expiresAt, network: r.network, address: r.address, profile: r.profile };
    this.remember(session);
    return { ...session, created: r.created, linked: r.linked };
  }

  private async update(s: ProfileSession, payload: Record<string, unknown>): Promise<Profile> {
    const { profile } = await this.post<{ profile: Profile }>(payload, s.token);
    this.remember({ ...s, profile });
    return profile;
  }

  me(s: ProfileSession): Promise<Profile> {
    return this.update(s, { op: 'me' });
  }
  setUsername(s: ProfileSession, username: string): Promise<Profile> {
    return this.update(s, { op: 'set-username', username });
  }
  setDisplayName(s: ProfileSession, displayName: string): Promise<Profile> {
    return this.update(s, { op: 'set-name', displayName });
  }
  unlink(s: ProfileSession, wallet: ProfileWallet): Promise<Profile> {
    return this.update(s, { op: 'unlink', network: wallet.network, address: wallet.address });
  }
  async lookup(s: ProfileSession, query: string): Promise<FoundProfile[]> {
    return (await this.post<{ results: FoundProfile[] }>({ op: 'lookup', query }, s.token)).results;
  }
  /** Favourites kept with the profile (tokens and perps). */
  async favourites(s: ProfileSession): Promise<ProfileFavourite[]> {
    return (await this.post<{ favourites: ProfileFavourite[] }>({ op: 'favourites' }, s.token)).favourites ?? [];
  }
  async setFavourite(s: ProfileSession, f: Omit<ProfileFavourite, 'addedAt'> & { addedAt?: number }, on: boolean): Promise<void> {
    await this.post({ op: 'favourite', ...f, on }, s.token);
  }
  async signOutEverywhere(s: ProfileSession): Promise<void> {
    await this.post({ op: 'sign-out-all' }, s.token);
    this.forget();
  }
}

/** The wallet of a found person on one network, or null when they have none there (then no gift can be sent to them on it). */
export function walletOn(p: Profile, network: WalletFamily): string | null {
  return p.wallets.find((w) => w.network === network)?.address ?? null;
}
