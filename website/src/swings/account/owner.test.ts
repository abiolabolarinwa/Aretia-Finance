import { describe, expect, it } from 'vitest';
import { favouritesOwner, ownedKey, setFavouritesOwner } from './owner.js';
import { FavouriteStore } from './favourites.js';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const fav = (address: string) => ({ chain: 'solana' as const, address, symbol: 'T', name: 'T', icon: null });

describe('favourites belong to the connected wallet', () => {
  it('moves guest favourites into the first wallet, keeps each wallet apart, and shows none when signed out', () => {
    const st = mem();
    const store = new FavouriteStore(st);
    setFavouritesOwner(null, st);
    store.toggle(fav('A'.repeat(32)));
    setFavouritesOwner('WalletOne1111111111111111111111111', st);
    expect(favouritesOwner()).toBe('WalletOne1111111111111111111111111');
    expect(store.list().map((f) => f.address)).toEqual(['A'.repeat(32)]);
    expect(st.getItem('aretia-favourites-v1')).toBeNull();
    setFavouritesOwner('0xABCDEF0000000000000000000000000000000000', st);
    expect(store.list()).toEqual([]);
    store.toggle(fav('B'.repeat(32)));
    expect(ownedKey('x')).toBe('x:0xabcdef0000000000000000000000000000000000');
    setFavouritesOwner(null, st);
    expect(store.list()).toEqual([]);
    setFavouritesOwner('WalletOne1111111111111111111111111', st);
    expect(store.list().map((f) => f.address)).toEqual(['A'.repeat(32)]);
  });
});
