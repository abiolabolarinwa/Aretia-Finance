/**
 * "Delete my saved data" for what lives in Cloudflare D1: the wallet's record (email, country), its activity, and the watchlist kept
 * with its @username. An email account has a wallet on each network under one confirmed email, so all of that email's records go
 * together; otherwise the email itself would stay behind. The @username, posts and gift cards are not touched: other people use them
 * (a freed username could be taken by someone else and receive payments meant for this person).
 */
import type { D1Like } from './_d1Rest.js';

export async function eraseRecords(db: D1Like, network: 'evm' | 'solana', account: string): Promise<void> {
  const address = network === 'evm' ? account.toLowerCase() : account;
  const own = '(select address from user_wallets where address = ? and network = ? union select address from user_wallets where email = (select email from user_wallets where address = ? and network = ?))';
  const who = [address, network, address, network];
  // Activity first: it is found through the wallet rows, which go last. One batch, so it is all or nothing.
  await db.batch([
    db.prepare(`delete from user_activity where address = ? or address in ${own}`).bind(address, ...who),
    db.prepare('delete from profile_favourites where profile_id in (select profile_id from profile_wallets where network = ? and address_norm = ?)').bind(network, address),
    db.prepare(`delete from user_wallets where address in ${own}`).bind(...who),
  ]);
}
