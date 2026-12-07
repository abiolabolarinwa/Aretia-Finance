import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { D1Like, D1Statement } from './_d1Rest.js';
import { pushGiftNotices } from './_giftPush.js';

function sqlite(): { db: D1Like; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  for (const f of ['0001_profiles.sql', '0002_giftcards.sql']) raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', f), 'utf8'));
  const stmt = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(values as never[])),
  });
  return { raw, db: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())) } };
}
const NOW = 1_800_000_000_000;

describe('GiftCard push', () => {
  it('sends each new notice once to the person\'s existing channels, and never to anyone else', async () => {
    const { db, raw } = sqlite();
    raw.exec(`insert into profiles (id, username, created_at, updated_at) values ('p1','bob',0,0),('p2','ada',0,0);
      insert into profile_wallets values ('solana','BobSol','BobSol','p1',0),('evm','0xb0','0xB0','p1',0),('solana','AdaSol','AdaSol','p2',0);
      insert into gift_cards (id, network, ref, sender_profile, recipient_profile, sender_address, recipient_address, amount_units, theme, expiry, created_at, updated_at) values ('g1','solana','0x01','p2','p1','AdaSol','BobSol','1000000','classic',0,0,0);
      insert into gift_card_notifications (profile_id, gift_id, kind, title, body, created_at) values ('p1','g1','received','You''ve received a gift!','x',${NOW - 1000}),('p2','g1','old','Old','x',${NOW - 2 * 86_400_000});`);
    const asked: string[] = [];
    const sent: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.includes('notify_channels?owner=in.')) {
        asked.push(decodeURIComponent(url));
        return Response.json([{ id: 5, owner: 'solana:BobSol', kind: 'fcm', ref: 'tok', secret: null }]);
      }
      if (url.includes('fcm.googleapis.com') || url.includes('oauth2')) {
        sent.push(url);
        return Response.json({ access_token: 't', expires_in: 3600, name: 'ok' });
      }
      void init;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SITE_ORIGIN: 'https://aretiafinance.com' };
    const r1 = await pushGiftNotices(db, env, fetchImpl, NOW);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('"solana:BobSol"');
    expect(asked[0]).toContain('"evm:0xb0"');
    expect(asked[0]).not.toContain('AdaSol');
    expect(r1.pushed + r1.skipped).toBeLessThanOrEqual(1);
    const again = await pushGiftNotices(db, env, fetchImpl, NOW);
    expect(again).toEqual({ pushed: 0, skipped: 0 });
    // The day-old one was never pushed.
    expect(raw.prepare("select pushed_at from gift_card_notifications where kind = 'old'").get()).toEqual({ pushed_at: null });
  });
});
