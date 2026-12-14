/**
 * Whose favourites are shown: the wallet connected now (owner 2026-12-14: favourites belong to the person, not the computer).
 * Each wallet has its own saved list on the device; signed out, a separate guest list is used. The first time a wallet is seen,
 * favourites saved as a guest (or before this change, when all favourites were the computer's) move into that wallet's list.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
let owner: string | null = null;
const listeners = new Set<() => void>();
/** The lists kept per wallet. */
export const OWNED_BASES = ['aretia-favourites-v1', 'aretia-perp-favourites'] as const;

const browser = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** The wallet whose favourites are shown, or null when signed out. */
export const favouritesOwner = (): string | null => owner;

/** The storage key of a list for the wallet connected now (the base key itself when signed out). */
export const ownedKey = (base: string): string => (owner ? `${base}:${owner}` : base);

/** Called when the connected wallet changes: lists are re-read. */
export function onFavouritesOwner(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Sets the connected wallet (null when signed out). A guest list moves into a wallet's own list when that one is still empty. */
export function setFavouritesOwner(address: string | null, store: Store | null = browser()): void {
  const next = address ? (address.startsWith('0x') ? address.toLowerCase() : address) : null;
  if (next === owner) return;
  owner = next;
  if (next && store) {
    for (const base of OWNED_BASES) {
      try {
        const guest = store.getItem(base);
        const own = store.getItem(`${base}:${next}`);
        if (guest && guest !== '[]' && (!own || own === '[]')) store.setItem(`${base}:${next}`, guest);
        if (guest) store.removeItem(base);
      } catch {
        // storage blocked: nothing to move
      }
    }
  }
  for (const fn of listeners) fn();
}
