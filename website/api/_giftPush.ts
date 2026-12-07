/**
 * GiftCard push: hands each new GiftCard notification (D1, gift_card_notifications) to the push channels Aretia already has for the
 * person's wallets (browser push and the phone app, api/_swingsNotify.ts `deliver`), so there is one notification system, not two.
 * A notification is pushed at most once (pushed_at), and only ones made in the last day, so a late run never sends stale news.
 * Messages carry the title, the text and a link to the gift; nothing else.
 */
import type { D1Like } from './_d1Rest.js';
import { deliver, type NotifyEnv } from './_swingsNotify.js';
import { rest } from './_swingsAccount.js';
import { supabaseBase } from '../src/swings/tokens/supabaseAuth.js';

type Row = Record<string, unknown>;
const DAY = 86_400_000;

export async function pushGiftNotices(d1: D1Like, env: NotifyEnv, fetchImpl: typeof fetch, now: number, limit = 100): Promise<{ pushed: number; skipped: number }> {
  const url = supabaseBase(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const rows = (await d1.prepare('select n.id, n.profile_id, n.gift_id, n.title, n.body from gift_card_notifications n where n.pushed_at is null and n.created_at > ? order by n.id limit ?').bind(now - DAY, limit).all<Row>()).results;
  if (rows.length === 0) return { pushed: 0, skipped: 0 };
  let pushed = 0;
  let skipped = 0;
  const db = url && key ? rest(url, key, fetchImpl) : null;
  for (const n of rows) {
    // Marked first, so a crash halfway never sends it twice.
    await d1.prepare('update gift_card_notifications set pushed_at = ? where id = ? and pushed_at is null').bind(now, n.id).run();
    if (!db) {
      skipped++;
      continue;
    }
    const wallets = (await d1.prepare('select network, address_norm from profile_wallets where profile_id = ?').bind(n.profile_id).all<Row>()).results;
    const owners = wallets.map((w) => `${w.network}:${w.address_norm}`);
    if (owners.length === 0) continue;
    let channels: { id: number; owner: string; kind: 'webpush' | 'fcm'; ref: string; secret: string | null }[] = [];
    try {
      channels = (await db.call(`notify_channels?owner=in.(${owners.map((o) => `"${o.replace(/"/g, '')}"`).join(',')})&select=id,owner,kind,ref,secret`)) as typeof channels;
    } catch {
      skipped++;
      continue;
    }
    const origin = (env.SITE_ORIGIN ?? '').replace(/\/$/, '');
    let ok = false;
    for (const ch of channels) ok = (await deliver(env, fetchImpl, db, ch, { kind: 'gift', title: String(n.title), body: String(n.body), url: `${origin}/giftcard?gift=${String(n.gift_id)}` }, now)) || ok;
    if (ok) pushed++;
  }
  return { pushed, skipped };
}
