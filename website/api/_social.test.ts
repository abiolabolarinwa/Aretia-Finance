import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resetRateLimit } from './_rpcProxy.js';
import type { D1Like, D1Statement } from './_d1Rest.js';
import { issueProfileSession } from './_profiles.js';
import { AUTO_HIDE_REPORTS, cleanPost, cleanToken, handleSocial, POSTS_PER_WINDOW } from './_social.js';

const NOW = 1_800_000_000_000;
const SECRET = 'social-test-secret';
const ADMIN = '0x' + 'a'.repeat(40);

function sqlite(): { db: D1Like; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', '0001_profiles.sql'), 'utf8'));
  raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', '0007_social.sql'), 'utf8'));
  raw.exec('pragma foreign_keys = on');
  const stmt = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v: unknown[]) => stmt(sql, v.map((x) => (x === undefined ? null : x))),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(values as never[])),
  });
  return { raw, db: { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())) } };
}

let db: D1Like;
let raw: DatabaseSync;
function person(id: string, username: string | null, owner = `solana:${id}`): string {
  raw.prepare('insert into profiles (id, username, created_at, updated_at) values (?, ?, ?, ?)').run(id, username, NOW, NOW);
  return `Bearer ${issueProfileSession(SECRET, id, owner, NOW, 0).token}`;
}
async function call(body: unknown, authorization: string | null = null, now = NOW) {
  const out = await handleSocial({ method: 'POST', origin: 'https://aretiafinance.com', authorization, ip: '1.2.3.4', body, db, env: { SWINGS_SESSION_SECRET: SECRET, ADMIN_WALLETS: ADMIN }, now });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads arbitrary JSON fields
  return { status: out.status, data: JSON.parse(out.body || '{}') as Record<string, any> };
}

beforeEach(() => {
  resetRateLimit();
  ({ db, raw } = sqlite());
});

describe('social posts', () => {
  it('cleans text and token tags', () => {
    expect(cleanPost('  hi​\n\n\n\nthere ')).toBe('hi\n\nthere');
    expect(cleanPost('')).toBeNull();
    expect(cleanPost('x'.repeat(281))).toBeNull();
    expect(cleanToken({ chain: 'ethereum', address: '0x' + 'B'.repeat(40), symbol: 'X' })?.address).toBe('0x' + 'b'.repeat(40));
    expect(cleanToken({ chain: 'mars', address: '0x' + 'b'.repeat(40) })).toBeNull();
    expect(cleanToken({ chain: 'solana', address: '0x12' })).toBeNull();
  });

  it('needs a session and a username to post; anyone reads the feed', async () => {
    expect((await call({ op: 'post', body: 'gm' })).status).toBe(401);
    const noName = person('p0', null);
    expect((await call({ op: 'post', body: 'gm' }, noName)).status).toBe(403);
    const alice = person('p1', 'alice');
    const made = await call({ op: 'post', body: 'gm $SOL', token: { chain: 'solana', address: 'So11111111111111111111111111111111111111112', symbol: 'SOL' } }, alice);
    expect(made.status).toBe(200);
    expect(made.data.post).toMatchObject({ body: 'gm $SOL', author: { username: 'alice' }, token: { symbol: 'SOL' }, likes: 0, mine: true });
    const feed = await call({ op: 'feed' });
    expect(feed.data.posts).toHaveLength(1);
    expect(feed.data.posts[0].mine).toBe(false);
  });

  it('limits how often one person posts', async () => {
    const alice = person('p1', 'alice');
    for (let i = 0; i < POSTS_PER_WINDOW; i++) expect((await call({ op: 'post', body: `n${i}` }, alice, NOW + i)).status).toBe(200);
    expect((await call({ op: 'post', body: 'one more' }, alice, NOW + 10)).status).toBe(429);
  });

  it('likes once per person, and unlikes', async () => {
    const alice = person('p1', 'alice');
    const bob = person('p2', 'bob');
    const id = (await call({ op: 'post', body: 'hello' }, alice)).data.post.id;
    expect((await call({ op: 'like', id }, bob)).data).toEqual({ likes: 1, liked: true });
    expect((await call({ op: 'like', id }, bob)).data.likes).toBe(1);
    expect((await call({ op: 'feed' }, bob)).data.posts[0]).toMatchObject({ likes: 1, liked: true });
    expect((await call({ op: 'unlike', id }, bob)).data.likes).toBe(0);
  });

  it('hides a post once enough different people report it', async () => {
    const alice = person('p1', 'alice');
    const id = (await call({ op: 'post', body: 'buy my coin' }, alice)).data.post.id;
    expect((await call({ op: 'report', id, reason: 'spam' }, alice)).status).toBe(400);
    for (let i = 0; i < AUTO_HIDE_REPORTS; i++) {
      const r = person(`r${i}`, `rep${i}`);
      await call({ op: 'report', id, reason: 'scam' }, r);
      await call({ op: 'report', id, reason: 'scam' }, r);
    }
    expect((await call({ op: 'feed' })).data.posts).toHaveLength(0);
  });

  it('lets authors delete and only administrators hide', async () => {
    const alice = person('p1', 'alice');
    const bob = person('p2', 'bob');
    const admin = person('p3', 'boss', `evm:${ADMIN}`);
    const id = (await call({ op: 'post', body: 'one' }, alice)).data.post.id;
    expect((await call({ op: 'delete', id }, bob)).status).toBe(403);
    expect((await call({ op: 'hide', id }, bob)).status).toBe(403);
    expect((await call({ op: 'hide', id }, admin)).status).toBe(200);
    expect((await call({ op: 'feed' })).data.posts).toHaveLength(0);
    await call({ op: 'unhide', id }, admin);
    expect((await call({ op: 'delete', id }, alice)).status).toBe(200);
    expect((await call({ op: 'feed' })).data.posts).toHaveLength(0);
  });
});
