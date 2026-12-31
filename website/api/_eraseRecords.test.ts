import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { D1Like, D1Statement } from './_d1Rest';
import { eraseRecords } from './_eraseRecords';
import { handleRecord } from './_records';

function setup() {
  const raw = new DatabaseSync(':memory:');
  const run = (f: string): void => raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', f), 'utf8'));
  for (const f of ['0001_profiles.sql', '0003_user_records.sql', '0008_profile_favourites.sql']) run(f);
  const stmt = (sql: string, v: unknown[] = []): D1Statement => ({
    bind: (...x: unknown[]) => stmt(sql, x),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(v as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(v as never[])),
  });
  const db: D1Like = { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
  return { raw, db, run, col: (sql: string) => raw.prepare(sql).all().map((r) => Object.values(r)[0]) };
}
const EVM = '0x' + 'ab'.repeat(20);
const OTHER = '0x' + 'cd'.repeat(20);
const SOL = 'So11111111111111111111111111111111111111112';

describe('delete my saved data, in D1', () => {
  it('erases the wallet, the other wallet of the same email, their activity and the watchlist, and nobody else', async () => {
    const { raw, db, col } = setup();
    const wallet = raw.prepare('insert into user_wallets (address, network, email, country, first_seen, last_seen) values (?, ?, ?, ?, 1, 1)');
    wallet.run(EVM, 'evm', 'a@b.co', 'NG');
    wallet.run(SOL, 'solana', 'a@b.co', 'NG');
    wallet.run(OTHER, 'evm', null, 'GB');
    const act = raw.prepare("insert into user_activity (id, address, network, chain, kind, tx, at) values (?, ?, ?, 'x', 'swap', 't', 1)");
    act.run('1', EVM, 'evm');
    act.run('2', SOL, 'solana');
    act.run('3', OTHER, 'evm');
    raw.exec(`insert into profiles (id, username, created_at, updated_at) values ('p', 'ann', 1, 1), ('q', 'bob', 1, 1);
      insert into profile_wallets values ('evm', '${EVM}', '${EVM}', 'p', 1), ('evm', '${OTHER}', '${OTHER}', 'q', 1);
      insert into profile_favourites (profile_id, kind, chain, address, added_at) values ('p', 'token', 'base', 'x', 1), ('q', 'token', 'base', 'x', 1);`);
    await eraseRecords(db, 'evm', EVM.toUpperCase().replace('0X', '0x'));
    expect(col('select address from user_wallets')).toEqual([OTHER]);
    expect(col('select id from user_activity')).toEqual(['3']);
    expect(col('select profile_id from profile_favourites')).toEqual(['q']);
    expect(col('select username from profiles order by id')).toEqual(['ann', 'bob']);
  });

  it('a wallet with no email takes nobody else with it', async () => {
    const { raw, db, col } = setup();
    raw.exec(`insert into user_wallets (address, network, first_seen, last_seen) values ('${EVM}', 'evm', 1, 1), ('${OTHER}', 'evm', 1, 1); insert into user_activity (id, address, network, chain, kind, tx, at) values ('1', '${EVM}', 'evm', 'x', 'swap', 't', 1);`);
    await eraseRecords(db, 'evm', EVM);
    expect(col('select address from user_wallets')).toEqual([OTHER]);
    expect(col('select id from user_activity')).toEqual([]);
  });

  it('keeps only the country, clears an old region and city when a wallet is seen, and 0010 clears the rest', async () => {
    const { raw, db, run, col } = setup();
    raw.exec(`insert into user_wallets (address, network, country, region, city, first_seen, last_seen) values ('${EVM}', 'evm', 'NG', 'Lagos', 'Ikeja', 1, 1), ('${OTHER}', 'evm', 'GB', 'Kent', 'Dover', 1, 1);`);
    const base = { method: 'POST', origin: 'https://aretiafinance.com', ip: '9', db, env: { RPC_ALLOWED_ORIGINS: 'https://aretiafinance.com' }, place: { country: 'NG' }, fetchImpl: fetch, now: 5 };
    expect((await handleRecord({ ...base, body: { op: 'seen', address: EVM, network: 'evm' } })).status).toBe(204);
    expect((await handleRecord({ ...base, verify: async () => 'ok', body: { op: 'activity', address: EVM, network: 'evm', chain: 'base', kind: 'swap', tx: '0x' + '1'.repeat(64) } })).status).toBe(204);
    expect(col(`select city from user_wallets where address = '${EVM}'`)).toEqual([null]);
    expect(col('select country from user_activity')).toEqual(['NG']);
    run('0010_drop_region_city.sql');
    expect(col('select region from user_wallets where region is not null or city is not null')).toEqual([]);
  });
});
