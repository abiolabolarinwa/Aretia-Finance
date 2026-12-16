/**
 * Favourite tokens. Kept in this browser always (so they work before anyone signs in), and joined with the copy saved to
 * the wallet address when the person signs in. A favourite is a pointer to a token, not a recommendation.
 */
import type { StorageLike } from '../history.js';
import { CHAIN_IDS, type ChainId } from '../core/types.js';
import { onFavouritesOwner, ownedKey } from './owner.js';

export interface Favourite {
  chain: ChainId;
  address: string;
  symbol: string;
  name: string;
  icon: string | null;
  addedAt: number;
}

const KEY = 'aretia-favourites-v1';
/** Fired on window when a favourite is added or removed here (detail: { fav, on }), and when a list was rewritten (no detail). */
export const FAVOURITES_EVENT = 'aretia:favourites';
const MAX = 500;

const norm = (chain: ChainId, address: string): string => (chain === 'solana' ? address : address.toLowerCase());
const same = (a: { chain: string; address: string }, chain: ChainId, address: string): boolean => a.chain === chain && norm(a.chain as ChainId, a.address) === norm(chain, address);

const valid = (v: unknown): v is Favourite => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.chain === 'string' && (CHAIN_IDS as readonly string[]).includes(o.chain) && typeof o.address === 'string' && o.address.length >= 20 && typeof o.symbol === 'string' && typeof o.name === 'string' && (o.icon === null || typeof o.icon === 'string') && typeof o.addedAt === 'number';
};

export class FavouriteStore {
  private listeners: (() => void)[] = [];

  constructor(private readonly storage: StorageLike | null) {
    // Another wallet connected (or signed out): its own favourites are shown.
    onFavouritesOwner(() => { for (const l of this.listeners) l(); });
    // Another copy of the store (the profile sync) rewrote the list: this one shows it too.
    if (typeof window !== 'undefined') window.addEventListener(FAVOURITES_EVENT, (e) => { if (!(e as CustomEvent).detail) for (const l of this.listeners) l(); });
  }

  list(): Favourite[] {
    try {
      const raw = this.storage?.getItem(ownedKey(KEY));
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return (Array.isArray(parsed) ? parsed.filter(valid) : []).sort((a, b) => b.addedAt - a.addedAt);
    } catch {
      return [];
    }
  }

  private write(items: Favourite[]): void {
    try {
      this.storage?.setItem(ownedKey(KEY), JSON.stringify(items.slice(0, MAX)));
    } catch {
      // not saved: favourites are a convenience
    }
    for (const l of this.listeners) l();
  }

  has(chain: ChainId, address: string): boolean {
    return this.list().some((f) => same(f, chain, address));
  }

  /** Adds the token if it is not a favourite, removes it if it is. Returns whether it is a favourite now. */
  toggle(fav: Omit<Favourite, 'addedAt'>, now: number = Date.now()): boolean {
    const all = this.list();
    const announce = (on: boolean): void => {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FAVOURITES_EVENT, { detail: { fav: { ...fav, addedAt: now }, on } }));
    };
    if (all.some((f) => same(f, fav.chain, fav.address))) {
      this.write(all.filter((f) => !same(f, fav.chain, fav.address)));
      announce(false);
      return false;
    }
    this.write([{ ...fav, addedAt: now }, ...all]);
    announce(true);
    return true;
  }

  /** Joins favourites saved to the wallet with these ones; a token in both keeps the earlier date. Returns the ones only this device had. */
  merge(saved: Favourite[]): Favourite[] {
    const local = this.list();
    const joined = new Map<string, Favourite>();
    for (const f of [...saved.filter(valid), ...local]) {
      const k = `${f.chain}:${norm(f.chain, f.address)}`;
      const prev = joined.get(k);
      if (!prev || f.addedAt < prev.addedAt) joined.set(k, f);
    }
    this.write([...joined.values()].sort((a, b) => b.addedAt - a.addedAt));
    return local.filter((f) => !saved.some((s) => same(s, f.chain, f.address)));
  }

  /** Replaces this list with the account's saved favourites (the account is the source of truth once this device has synced). */
  replace(saved: Favourite[]): void {
    this.write(saved.filter(valid).sort((x, y) => y.addedAt - x.addedAt));
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }
}
