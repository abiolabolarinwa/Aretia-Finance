/**
 * Favourites follow the person, with no extra sign-in (owner 2026-12-14): they are kept with the Aretia profile, whose sign-in is
 * done once to claim an @username. When the connected wallet has a profile session on this device, its saved favourites are joined
 * with this device's (both ways), and every star added or removed afterwards is saved at once. Without a profile session nothing is
 * sent; the favourites stay with the wallet on this device (src/swings/account/owner.ts).
 */
import { browserStorage } from '../swings/history.js';
import { FavouriteStore, FAVOURITES_EVENT, type Favourite } from '../swings/account/favourites.js';
import { favouritesOwner, onFavouritesOwner, ownedKey } from '../swings/account/owner.js';
import { ProfileClient, PROFILE_EVENT, type ProfileSession } from './client.js';
import { CHAIN_IDS, type ChainId } from '../swings/core/types.js';

const PERP_KEY = 'aretia-perp-favourites';
const client = (): ProfileClient => new ProfileClient(browserStorage());

/** The profile session for the wallet connected now, or null. */
function sessionNow(): ProfileSession | null {
  const owner = favouritesOwner();
  const s = client().saved();
  if (!owner || !s) return null;
  const a = s.address.startsWith('0x') ? s.address.toLowerCase() : s.address;
  const linked = s.profile.wallets.some((w) => (w.address.startsWith('0x') ? w.address.toLowerCase() : w.address) === owner);
  return a === owner || linked ? s : null;
}

function readPerps(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(ownedKey(PERP_KEY)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

let syncedFor = '';
let busy = false;
async function pull(): Promise<void> {
  const s = sessionNow();
  if (!s || busy) return;
  const key = `${favouritesOwner()}|${s.token.slice(-12)}`;
  if (key === syncedFor) return;
  busy = true;
  try {
    const c = client();
    const saved = await c.favourites(s);
    // Tokens: joined both ways (FavouriteStore.merge keeps the earlier date); the ones only this device had are saved.
    const store = new FavouriteStore(browserStorage());
    const tokens: Favourite[] = saved
      .filter((f) => f.kind === 'token' && (CHAIN_IDS as readonly string[]).includes(f.chain))
      .map((f) => ({ chain: f.chain as ChainId, address: f.address, symbol: f.symbol, name: f.name, icon: f.icon, addedAt: f.addedAt }));
    // The first sync of this account on this device joins both lists; after that the account's list wins, so a star removed
    // on another device is removed here too (owner 2026-12-16: favourites belong to the account, not the computer).
    const seenKey = `aretia-fav-synced:${favouritesOwner()}`;
    const first = !localStorage.getItem(seenKey);
    const onlyHere = first ? store.merge(tokens) : (store.replace(tokens), []);
    for (const f of onlyHere) await c.setFavourite(s, { kind: 'token', chain: f.chain, address: f.address, symbol: f.symbol, name: f.name, icon: f.icon, addedAt: f.addedAt }, true);
    // Perps: the same, by coin.
    const savedPerps = saved.filter((f) => f.kind === 'perp').map((f) => f.address);
    const localPerps = readPerps();
    const joined = (first ? [...new Set([...localPerps, ...savedPerps])] : savedPerps).slice(0, 200);
    try {
      localStorage.setItem(ownedKey(PERP_KEY), JSON.stringify(joined));
    } catch {
      // not kept
    }
    for (const coin of first ? localPerps.filter((x) => !savedPerps.includes(x)) : []) await c.setFavourite(s, { kind: 'perp', chain: 'hyperliquid', address: coin, symbol: coin, name: coin, icon: null }, true);
    syncedFor = key;
    try {
      localStorage.setItem(seenKey, '1');
    } catch {
      // not kept: the next sync joins again
    }
    window.dispatchEvent(new Event(FAVOURITES_EVENT));
  } catch {
    // Aretia could not be reached or the session ended: tried again on the next change
  } finally {
    busy = false;
  }
}

/** Starts the sync: on a wallet change, on a profile sign-in, and on every star. */
export function initFavouritesSync(): void {
  onFavouritesOwner(() => void pull());
  window.addEventListener(PROFILE_EVENT, () => void pull());
  window.addEventListener(FAVOURITES_EVENT, (e) => {
    const d = (e as CustomEvent<{ fav: Favourite; on: boolean } | undefined>).detail;
    const s = sessionNow();
    if (!d || !s) return;
    void client().setFavourite(s, { kind: 'token', chain: d.fav.chain, address: d.fav.address, symbol: d.fav.symbol, name: d.fav.name, icon: d.fav.icon, addedAt: d.fav.addedAt }, d.on).catch(() => undefined);
  });
  window.addEventListener('aretia:perp-favourite', (e) => {
    const d = (e as CustomEvent<{ coin: string; on: boolean }>).detail;
    const s = sessionNow();
    if (!d || !s) return;
    void client().setFavourite(s, { kind: 'perp', chain: 'hyperliquid', address: d.coin, symbol: d.coin, name: d.coin, icon: null }, d.on).catch(() => undefined);
  });
  // Changes made on another device show up when the app comes back to the front, and every minute while it is open.
  const again = (): void => {
    syncedFor = '';
    void pull();
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') again(); });
  window.addEventListener('focus', again);
  setInterval(() => { if (document.visibilityState === 'visible') again(); }, 60_000);
  void pull();
}
