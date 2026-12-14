import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ed25519 } from '@noble/curves/ed25519';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak256 } from '../src/swings/core/keccak.js';
import { loginMessage, type LoginPurpose } from '../src/swings/account/loginMessage.js';
import { resetRateLimit } from './_rpcProxy.js';
import { resetBudgets } from './_limits.js';
import { verifyLogin } from './_swingsAuth.js';
import type { D1Like, D1Statement } from './_d1Rest.js';
import { handleProfile, type ProfileInput } from './_profiles.js';
import { checkUsername, cleanDisplayName, USERNAME_CHANGE_MS } from '../src/profile/username.js';

const NOW = 1_800_000_000_000;
const ORIGIN = 'https://aretiafinance.com';
const DOMAIN = 'aretiafinance.com';
const ENV = { SWINGS_SESSION_SECRET: 'profile-test-secret' };
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const toBase58 = (bytes: Uint8Array): string => {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)]! + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = '1' + s;
  }
  return s;
};

/** A real SQLite database with the real d1-aretia schema, behind the D1 binding interface. */
function sqlite(): D1Like {
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', '0001_profiles.sql'), 'utf8'));
  raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', '0008_profile_favourites.sql'), 'utf8'));
  raw.exec('pragma foreign_keys = on');
  const stmt = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v: unknown[]) => stmt(sql, v.map((x) => (x === undefined ? null : x))),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(values as never[])),
  });
  return {
    prepare: (sql) => stmt(sql),
    async batch(list) {
      raw.exec('begin');
      try {
        const out = [];
        for (const s of list) out.push(await s.run());
        raw.exec('commit');
        return out;
      } catch (e) {
        raw.exec('rollback');
        throw e;
      }
    },
  };
}

type Signer = (nonce: string, purpose?: LoginPurpose) => { address: string; message: string; signature: string };
function solanaSigner(): Signer {
  const priv = ed25519.utils.randomPrivateKey();
  const address = toBase58(ed25519.getPublicKey(priv));
  return (nonce, purpose = 'profile') => {
    const message = loginMessage({ purpose, family: 'solana', address, domain: DOMAIN, issuedAt: NOW, nonce });
    return { address, message, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(message), priv)).toString('base64') };
  };
}
function evmSigner(): Signer {
  const priv = secp256k1.utils.randomPrivateKey();
  const address = '0x' + Buffer.from(keccak256(secp256k1.getPublicKey(priv, false).slice(1)).slice(12)).toString('hex');
  return (nonce, purpose = 'profile') => {
    const message = loginMessage({ purpose, family: 'evm', address, domain: DOMAIN, issuedAt: NOW, nonce });
    const body = new TextEncoder().encode(message);
    const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`);
    const joined = new Uint8Array(prefix.length + body.length);
    joined.set(prefix);
    joined.set(body, prefix.length);
    const sig = secp256k1.sign(keccak256(joined), priv);
    return { address, message, signature: '0x' + sig.toCompactHex() + (27 + sig.recovery).toString(16) };
  };
}

let db: D1Like;
let ip = 0;
async function call(body: unknown, token?: string, over: Partial<ProfileInput> = {}) {
  const out = await handleProfile({ method: 'POST', origin: ORIGIN, authorization: token ? `Bearer ${token}` : null, ip: `10.0.0.${ip}`, body, db, env: ENV, now: NOW, ...over });
  return { status: out.status, data: out.body ? JSON.parse(out.body) : null };
}
async function login(sign: Signer, token?: string) {
  const { data } = await call({ op: 'nonce' });
  const s = sign(data.nonce);
  return call({ op: 'login', message: s.message, signature: s.signature }, token);
}

beforeEach(() => {
  db = sqlite();
  resetRateLimit();
  resetBudgets();
  ip++;
});

describe('username rules', () => {
  it('accepts plain names and lower-cases them', () => {
    expect(checkUsername('@Ada_99')).toEqual({ ok: true, username: 'ada_99' });
  });
  it.each(['ab', 'a'.repeat(21), 'has space', 'émile', '12345', '_ada', 'ada_', 'a__b', 'admin', 'aretia_help', 'Support'])('refuses %s', (u) => {
    expect(checkUsername(u).ok).toBe(false);
  });
  it('display names: trims, refuses control and bidi characters and over-long text', () => {
    expect(cleanDisplayName('  Ada   Lovelace ')).toBe('Ada Lovelace');
    expect(cleanDisplayName('')).toBe('');
    expect(cleanDisplayName('evil\u202Eeman')).toBeNull();
    expect(cleanDisplayName('x'.repeat(41))).toBeNull();
  });
});

describe('profile sign-in', () => {
  it('a new wallet makes a profile; signing in again returns the same one', async () => {
    const a = solanaSigner();
    const first = await login(a);
    expect(first.status).toBe(200);
    expect(first.data.created).toBe(true);
    expect(first.data.profile.wallets).toHaveLength(1);
    const again = await login(a);
    expect(again.data.created).toBe(false);
    const me = await call({ op: 'me' }, again.data.token);
    expect(me.data.profile.wallets[0].address).toBe(first.data.address);
  });

  it('refuses a wallet or game sign-in message, a replayed nonce and a forged token', async () => {
    const a = evmSigner();
    for (const purpose of ['wallet', 'game'] as const) {
      const { data } = await call({ op: 'nonce' });
      const s = a(data.nonce, purpose);
      expect((await call({ op: 'login', message: s.message, signature: s.signature })).status).toBe(401);
    }
    const { data } = await call({ op: 'nonce' });
    const s = a(data.nonce);
    expect((await call({ op: 'login', message: s.message, signature: s.signature })).status).toBe(200);
    expect((await call({ op: 'login', message: s.message, signature: s.signature })).status).toBe(401);
    expect((await call({ op: 'me' }, 'p1.e30.00')).status).toBe(401);
    // A profile message is refused by the wallet's own check.
    expect(verifyLogin({ message: s.message, signature: s.signature, domain: DOMAIN, now: NOW }).ok).toBe(false);
  });

  it('refuses other origins and non-POST', async () => {
    expect((await call({ op: 'nonce' }, undefined, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call({ op: 'nonce' }, undefined, { method: 'GET' })).status).toBe(405);
  });

  it('links a second wallet (other network) to the signed-in profile, and refuses a wallet owned by someone else', async () => {
    const sol = solanaSigner();
    const eth = evmSigner();
    const other = evmSigner();
    const s = await login(sol);
    const linked = await login(eth, s.data.token);
    expect(linked.data.linked).toBe(true);
    expect(linked.data.profile.wallets.map((w: { network: string }) => w.network).sort()).toEqual(['evm', 'solana']);
    // Signing in with the linked wallet alone reaches the same profile.
    const viaEth = await login(eth);
    expect(viaEth.data.profile.wallets).toHaveLength(2);
    // A wallet on another profile cannot be pulled in.
    await login(other);
    expect((await login(other, s.data.token)).status).toBe(409);
  });

  it('sign out everywhere ends older tokens', async () => {
    const a = solanaSigner();
    const s = await login(a);
    expect((await call({ op: 'sign-out-all' }, s.data.token)).status).toBe(200);
    expect((await call({ op: 'me' }, s.data.token)).status).toBe(401);
    const fresh = await login(a);
    expect((await call({ op: 'me' }, fresh.data.token)).status).toBe(200);
  });

  it('suspended profiles cannot use their sessions', async () => {
    const s = await login(solanaSigner());
    await db.prepare("update profiles set status = 'suspended'").run();
    expect((await call({ op: 'me' }, s.data.token)).status).toBe(401);
  });
});

describe('usernames', () => {
  it('choose, unique (case-insensitive), change only after 30 days', async () => {
    const a = await login(solanaSigner());
    const b = await login(evmSigner());
    expect((await call({ op: 'set-username', username: 'Ada' }, a.data.token)).data.profile.username).toBe('ada');
    expect((await call({ op: 'set-username', username: 'ADA' }, b.data.token)).status).toBe(409);
    expect((await call({ op: 'set-username', username: 'no way' }, b.data.token)).status).toBe(400);
    // The first change is free; the clock starts with it.
    expect((await call({ op: 'set-username', username: 'ada1' }, a.data.token)).status).toBe(200);
    const wait = await call({ op: 'set-username', username: 'ada2' }, a.data.token);
    expect(wait.status).toBe(429);
    expect(wait.data.after).toBe(NOW + USERNAME_CHANGE_MS);
    // 30 days on (sessions last 7, so the clock in the row is moved back instead).
    await db.prepare('update profiles set username_changed_at = ?').bind(NOW - USERNAME_CHANGE_MS).run();
    expect((await call({ op: 'set-username', username: 'ada2' }, a.data.token)).status).toBe(200);
    // The old name is free again.
    expect((await call({ op: 'set-username', username: 'ada' }, b.data.token)).status).toBe(200);
  });

  it('display name', async () => {
    const a = await login(solanaSigner());
    expect((await call({ op: 'set-name', displayName: ' Ada  L ' }, a.data.token)).data.profile.displayName).toBe('Ada L');
    expect((await call({ op: 'set-name', displayName: '' }, a.data.token)).data.profile.displayName).toBeNull();
  });
});

describe('lookup', () => {
  it('finds by prefix, by exact @name and by address; needs a session; `_` is not a wildcard', async () => {
    const solA = solanaSigner();
    const a = await login(solA);
    const b = await login(evmSigner());
    await call({ op: 'set-username', username: 'ada_l' }, a.data.token);
    await call({ op: 'set-username', username: 'adam' }, b.data.token);
    expect((await call({ op: 'lookup', query: 'ada' })).status).toBe(401);
    const prefix = await call({ op: 'lookup', query: 'ada' }, b.data.token);
    expect(prefix.data.results.map((r: { username: string }) => r.username)).toEqual(['adam', 'ada_l']);
    expect(prefix.data.results.find((r: { username: string }) => r.username === 'adam').self).toBe(true);
    const under = await call({ op: 'lookup', query: 'adaxl' }, b.data.token);
    expect(under.data.results).toEqual([]);
    const wild = await call({ op: 'lookup', query: 'ada_' }, b.data.token);
    expect(wild.data.results.map((r: { username: string }) => r.username)).toEqual(['ada_l']);
    const exact = await call({ op: 'lookup', query: '@ada' }, b.data.token);
    expect(exact.data.results).toEqual([]);
    const byAddr = await call({ op: 'lookup', query: a.data.address }, b.data.token);
    expect(byAddr.data.results[0].username).toBe('ada_l');
    expect(Object.keys(byAddr.data.results[0]).sort()).toEqual(['displayName', 'self', 'username', 'wallets']);
  });
});

describe('unlink', () => {
  it('cannot remove the last wallet or the one signed in with; can remove another', async () => {
    const sol = solanaSigner();
    const eth = evmSigner();
    const s = await login(sol);
    expect((await call({ op: 'unlink', network: 'solana', address: s.data.address }, s.data.token)).status).toBe(400);
    const l = await login(eth, s.data.token);
    expect((await call({ op: 'unlink', network: 'solana', address: s.data.address }, s.data.token)).status).toBe(400);
    const r = await call({ op: 'unlink', network: 'evm', address: l.data.address.toUpperCase().replace('0X', '0x') }, s.data.token);
    expect(r.status).toBe(200);
    expect(r.data.profile.wallets).toHaveLength(1);
  });
});

describe('Launch Box creator names (public)', () => {
  it('names only wallets that launched a token with Aretia', async () => {
    const { resetCreatorCache } = await import('./_profiles.js');
    resetCreatorCache();
    const a = await login(evmSigner());
    const b = await login(solanaSigner());
    await call({ op: 'set-username', username: 'maker' }, a.data.token);
    await call({ op: 'set-username', username: 'quiet' }, b.data.token);
    const aAddr: string = a.data.profile.wallets[0].address;
    const bAddr: string = b.data.profile.wallets[0].address;
    const fetchImpl = (async () => new Response(JSON.stringify({ launches: [{ creator: aAddr.toUpperCase().replace('0X', '0x') }] }))) as unknown as typeof fetch;
    const names = await call({ op: 'creators', addresses: [aAddr, bAddr] }, undefined, { fetchImpl });
    expect(names.data.names).toEqual({ [aAddr]: 'maker' });
    expect((await call({ op: 'creators', username: 'maker' }, undefined, { fetchImpl })).data.wallets).toEqual([aAddr]);
    expect((await call({ op: 'creators', username: 'quiet' }, undefined, { fetchImpl })).data.wallets).toEqual([]);
  });
});

describe('favourites kept with the profile', () => {
  it('adds, lists, removes, keeps profiles apart and refuses bad input or no session', async () => {
    const a = await login(solanaSigner());
    const b = await login(evmSigner());
    const tok = { kind: 'token', chain: 'ethereum', address: '0xABCDEF0000000000000000000000000000000001', symbol: 'TK', name: 'Token', icon: 'https://x.example/i.png' };
    expect((await call({ op: 'favourite', ...tok, on: true }, a.data.token)).status).toBe(200);
    expect((await call({ op: 'favourite', ...tok, on: true }, a.data.token)).status).toBe(200);
    expect((await call({ op: 'favourite', kind: 'perp', chain: 'hyperliquid', address: 'BTC', on: true }, a.data.token)).status).toBe(200);
    const list = (await call({ op: 'favourites' }, a.data.token)).data.favourites;
    expect(list).toHaveLength(2);
    expect(list.find((f: { kind: string }) => f.kind === 'token').address).toBe('0xabcdef0000000000000000000000000000000001');
    expect((await call({ op: 'favourites' }, b.data.token)).data.favourites).toEqual([]);
    expect((await call({ op: 'favourite', ...tok, on: false }, a.data.token)).status).toBe(200);
    expect((await call({ op: 'favourites' }, a.data.token)).data.favourites.map((f: { address: string }) => f.address)).toEqual(['BTC']);
    expect((await call({ op: 'favourite', kind: 'perp', chain: 'ethereum', address: 'BTC', on: true }, a.data.token)).status).toBe(400);
    expect((await call({ op: 'favourite', kind: 'token', chain: 'mars', address: 'x', on: true }, a.data.token)).status).toBe(400);
    expect((await call({ op: 'favourite', kind: 'token', chain: 'solana', address: '<script>', on: true }, a.data.token)).status).toBe(400);
    expect((await call({ op: 'favourites' })).status).toBe(401);
  });
});
