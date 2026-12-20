import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ed25519 } from '@noble/curves/ed25519';
import { loginMessage } from '../src/swings/account/loginMessage.js';
import { resetRateLimit } from './_rpcProxy.js';
import { resetBudgets } from './_limits.js';
import type { D1Like, D1Statement } from './_d1Rest.js';
import { handleProfile } from './_profiles.js';
import { handleGift, sweepGifts, type GiftEnv } from './_giftcard.js';
import { GIFT_CREATED, giftDiscriminator, toBase58 } from './_giftChain.js';
import { parseUsdc, formatUsdc } from '../src/giftcard/networks.js';

const NOW = 1_800_000_000_000;
const ORIGIN = 'https://aretiafinance.com';
const DOMAIN = 'aretiafinance.com';
const SECRET = 'gift-test-secret';
const CONTRACT = '0x' + 'ce'.repeat(20);
const PROGRAM = toBase58(new Uint8Array(32).fill(9));
const ENV: GiftEnv = { SWINGS_SESSION_SECRET: SECRET, GIFTCARD_ENABLED: '1', GIFTCARD_CONTRACT_ETHEREUM: CONTRACT, GIFTCARD_CONTRACT_SOLANA: PROGRAM, GIFTCARD_CONTRACT_BNB: CONTRACT };

function sqlite(): D1Like {
  const raw = new DatabaseSync(':memory:');
  for (const f of ['0001_profiles.sql', '0002_giftcards.sql']) raw.exec(readFileSync(join(__dirname, '..', 'd1-aretia', f), 'utf8'));
  raw.exec('pragma foreign_keys = on');
  const stmt = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v: unknown[]) => stmt(sql, v.map((x) => (x === undefined ? null : x))),
    all: async <T,>() => ({ results: raw.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(values as never[])),
  });
  return { prepare: (sql) => stmt(sql), batch: async (l) => Promise.all(l.map((s) => s.run())) };
}

// ---- a fake chain ----------------------------------------------------------------------------------------------------------
interface EvmGift { sender: string; recipient: string; amount: bigint; expiry: number; status: number; ref: string }
const chain = {
  block: 1000n,
  evm: new Map<bigint, EvmGift & { atBlock: bigint }>(),
  receipts: new Map<string, { status: string; blockNumber: string; logs: { address: string; topics: string[]; data: string }[] }>(),
  sol: new Map<string, Uint8Array>(),
  down: false,
};
const w = (n: bigint | number | string): string => (typeof n === 'string' ? n.replace(/^0x/, '').padStart(64, '0') : BigInt(n).toString(16).padStart(64, '0'));
const fakeFetch = (async (_url: string, init: RequestInit) => {
  if (chain.down) throw new TypeError('network down');
  const { method, params } = JSON.parse(String(init.body));
  const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });
  if (method === 'eth_blockNumber') return ok('0x' + chain.block.toString(16));
  if (method === 'eth_getTransactionReceipt') return ok(chain.receipts.get(params[0]) ?? null);
  if (method === 'eth_call') {
    const id = BigInt('0x' + params[0].data.slice(10));
    const at = BigInt(params[1]);
    const g = chain.evm.get(id);
    if (!g || g.atBlock > at) return ok('0x' + w(0).repeat(6));
    return ok('0x' + w(g.sender) + w(g.expiry) + w(g.recipient) + w(g.status) + w(g.amount) + w(g.ref));
  }
  if (method === 'getAccountInfo') {
    const d = chain.sol.get(params[0]);
    return ok({ value: d ? { owner: PROGRAM, data: [Buffer.from(d).toString('base64'), 'base64'] } : null });
  }
  if (method === 'getTransaction') return ok(null);
  return ok(null);
}) as typeof fetch;

/** The contract's create: stores the gift at the current block and writes a receipt with its GiftCreated log. */
function evmCreate(tx: string, id: bigint, g: EvmGift, status = '0x1') {
  chain.evm.set(id, { ...g, atBlock: chain.block });
  chain.receipts.set(tx, { status, blockNumber: '0x' + chain.block.toString(16), logs: status === '0x1' ? [{ address: CONTRACT, topics: [GIFT_CREATED, '0x' + w(id), '0x' + w(g.sender), '0x' + w(g.recipient)], data: '0x' + w(g.amount) + w(g.expiry) + w(g.ref) }] : [] });
}
async function solRecord(sender: Uint8Array, recipient: Uint8Array, id: bigint, amount: bigint, expiry: number, status: number, ref: string): Promise<Uint8Array> {
  const d = new Uint8Array(8 + 64 + 32 + 1 + 8 + 32 + 2);
  d.set(await giftDiscriminator(), 0);
  d.set(sender, 8);
  d.set(recipient, 40);
  const v = new DataView(d.buffer);
  v.setBigUint64(72, id, true);
  v.setBigUint64(80, amount, true);
  v.setBigInt64(96, BigInt(expiry), true);
  d[104] = status;
  d.set(Buffer.from(ref.slice(2), 'hex'), 113);
  return d;
}

// ---- people ------------------------------------------------------------------------------------------------------------------
let db: D1Like;
let nonceN = 0;
async function person(name: string, evmAddr: string) {
  // Profiles are made through the real sign-in (Solana key), then an EVM wallet row is added directly (its own tests live elsewhere).
  const priv = ed25519.utils.randomPrivateKey();
  const pub = ed25519.getPublicKey(priv);
  const address = toBase58(pub);
  const n = await handleProfile({ method: 'POST', origin: ORIGIN, authorization: null, ip: `1.1.1.${nonceN++}`, body: { op: 'nonce' }, db, env: ENV, now: NOW });
  const nonce = JSON.parse(n.body).nonce;
  const message = loginMessage({ purpose: 'profile', family: 'solana', address, domain: DOMAIN, issuedAt: NOW, nonce });
  const l = JSON.parse((await handleProfile({ method: 'POST', origin: ORIGIN, authorization: null, ip: '1.1.1.1', body: { op: 'login', message, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(message), priv)).toString('base64') }, db, env: ENV, now: NOW })).body);
  await handleProfile({ method: 'POST', origin: ORIGIN, authorization: `Bearer ${l.token}`, ip: '1.1.1.1', body: { op: 'set-username', username: name }, db, env: ENV, now: NOW });
  const pid = (await db.prepare('select profile_id from profile_wallets where address_norm = ?').bind(address).all<{ profile_id: string }>()).results[0]!.profile_id;
  await db.prepare('insert into profile_wallets (network, address_norm, address, profile_id, verified_at) values (?, ?, ?, ?, ?)').bind('evm', evmAddr.toLowerCase(), evmAddr, pid, NOW).run();
  return { token: l.token as string, sol: address, solKey: pub, evm: evmAddr };
}
async function gift(token: string | null, body: Record<string, unknown>, now = NOW, env = ENV) {
  const out = await handleGift({ method: 'POST', origin: ORIGIN, authorization: token ? `Bearer ${token}` : null, ip: '2.2.2.2', body, db, env, now, fetchImpl: fakeFetch });
  return { status: out.status, data: JSON.parse(out.body || 'null') };
}

let ada: Awaited<ReturnType<typeof person>>;
let bob: Awaited<ReturnType<typeof person>>;
let eve: Awaited<ReturnType<typeof person>>;
beforeEach(async () => {
  db = sqlite();
  resetRateLimit();
  resetBudgets();
  chain.block = 1000n;
  chain.evm.clear();
  chain.receipts.clear();
  chain.sol.clear();
  chain.down = false;
  ada = await person('ada', '0x' + 'a1'.repeat(20));
  bob = await person('bob', '0x' + 'b0'.repeat(20));
  eve = await person('eve', '0x' + 'e0'.repeat(20));
});

const draftBody = (over: Record<string, unknown> = {}) => ({ op: 'draft', recipient: '@bob', network: 'ethereum', amount: '100000000', expiryDays: 90, theme: 'birthday', message: 'Happy birthday!', senderAddress: ada.evm, ...over });

/** Ada drafts a $100 Ethereum gift to Bob and the contract records it at id 7. */
async function fundedEvmGift() {
  const d = await gift(ada.token, draftBody());
  expect(d.status).toBe(200);
  const s = d.data.sign;
  const tx = '0x' + '11'.repeat(32);
  evmCreate(tx, 7n, { sender: ada.evm, recipient: bob.evm, amount: 100_000_000n, expiry: s.expiry, status: 1, ref: s.ref });
  const f = await gift(ada.token, { op: 'funding', giftId: d.data.giftId, tx });
  return { giftId: d.data.giftId as string, sign: s, tx, funding: f };
}

describe('amount text', () => {
  it('parses and formats integer units', () => {
    expect(parseUsdc('12.5')).toBe(12_500_000n);
    expect(parseUsdc('0.0000001')).toBeNull();
    expect(parseUsdc('-1')).toBeNull();
    expect(formatUsdc(12_500_000n)).toBe('12.50');
    expect(formatUsdc('10000000000')).toBe('10,000.00');
  });
});

describe('networks', () => {
  it('only networks with a contract are enabled; BNB never is', async () => {
    const r = await gift(null, { op: 'networks' });
    const by = Object.fromEntries(r.data.networks.map((n: { key: string; enabled: boolean }) => [n.key, n.enabled]));
    expect(by).toMatchObject({ ethereum: true, solana: true, bnb: false, base: false, polygon: false });
  });
  it('is off without GIFTCARD_ENABLED', async () => {
    expect((await gift(null, { op: 'networks' }, NOW, { ...ENV, GIFTCARD_ENABLED: undefined })).status).toBe(503);
  });
});

describe('draft', () => {
  it('needs a session, and checks recipient, wallet, amount, network, expiry, theme and message', async () => {
    expect((await gift(null, draftBody())).status).toBe(401);
    expect((await gift(ada.token, draftBody({ recipient: 'nobody' }))).status).toBe(404);
    expect((await gift(ada.token, draftBody({ recipient: 'ada' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ senderAddress: bob.evm }))).data.error).toBe('sender-wallet');
    expect((await gift(ada.token, draftBody({ amount: '999999' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ amount: '10000000001' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ amount: '1.5' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ network: 'bnb' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ network: 'base' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ expiryDays: 3 }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ theme: 'x' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ message: 'a\u202Eb' }))).status).toBe(400);
    const ok = await gift(ada.token, draftBody());
    expect(ok.data.sign).toMatchObject({ contract: CONTRACT, recipient: bob.evm, amountUnits: '100000000', chainGiftId: null });
    expect(ok.data.sign.expiry).toBe(NOW / 1000 + 90 * 86_400);
  });
  it('a card-shop design goes only with its own amount', async () => {
    const diamond = await gift(ada.token, draftBody({ theme: 'diamond', amount: '100000000' }));
    expect(diamond.status).toBe(400);
    expect(diamond.data.message).toContain('10,000');
    expect((await gift(ada.token, draftBody({ theme: 'gold', amount: '5000000001' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ theme: 'silver', amount: '100000000' }))).status).toBe(200);
    // Mainnet (no GIFTCARD_TESTNET): at most 100 USDC per gift until the audit, so the Diamond card is refused even at its own amount.
    const big = await gift(ada.token, draftBody({ theme: 'diamond', amount: '10000000000' }));
    expect(big.status).toBe(400);
    expect(big.data.message).toContain('100.00 USDC for now');
    expect((await gift(ada.token, draftBody({ amount: '100000001' }))).status).toBe(400);
    expect((await gift(ada.token, draftBody({ amount: '100000000' }))).status).toBe(200);
  });
  it('a recipient never sees a draft', async () => {
    await gift(ada.token, draftBody());
    expect((await gift(bob.token, { op: 'list', box: 'received' })).data.gifts).toEqual([]);
  });
});

describe('EVM funding is read back from the chain', () => {
  it('stays funding until the block is deep enough, then becomes pending and notifies the recipient once', async () => {
    const { giftId, funding } = await fundedEvmGift();
    expect(funding.data.result).toBe('not-final');
    expect(funding.data.gift.status).toBe('funding');
    chain.block += 3n;
    const s = await gift(ada.token, { op: 'sync', giftId });
    expect(s.data.gift.status).toBe('pending');
    expect(s.data.gift.chainGiftId).toBe('7');
    expect(s.data.gift.createTxUrl).toBe('https://etherscan.io/tx/' + '0x' + '11'.repeat(32));
    await gift(ada.token, { op: 'sync', giftId });
    const n = await gift(bob.token, { op: 'notifications' });
    expect(n.data.items.map((i: { kind: string }) => i.kind)).toEqual(['received']);
    expect(n.data.items[0].title).toBe("You've received a gift!");
    expect(n.data.items[0].body).toBe('@ada sent you $100.00 USDC. Open Aretia GiftCard to see your gift.');
    expect((await gift(bob.token, { op: 'stats' })).data).toMatchObject({ received: 1, pending: 1, unseen: 1, receivedUsdc: '0.00' });
  });

  it('a page cannot claim a gift funded: a tx for a different amount or recipient fails, a reverted tx fails', async () => {
    const d = await gift(ada.token, draftBody());
    const tx = '0x' + '22'.repeat(32);
    evmCreate(tx, 8n, { sender: ada.evm, recipient: eve.evm, amount: 100_000_000n, expiry: d.data.sign.expiry, status: 1, ref: d.data.sign.ref });
    chain.block += 10n;
    const f = await gift(ada.token, { op: 'funding', giftId: d.data.giftId, tx });
    expect(f.data.gift.status).toBe('failed');
    const d2 = await gift(ada.token, draftBody());
    const tx2 = '0x' + '33'.repeat(32);
    evmCreate(tx2, 9n, { sender: ada.evm, recipient: bob.evm, amount: 100_000_000n, expiry: d2.data.sign.expiry, status: 1, ref: d2.data.sign.ref }, '0x0');
    chain.block += 10n;
    expect((await gift(ada.token, { op: 'funding', giftId: d2.data.giftId, tx: tx2 })).data.gift.status).toBe('failed');
    // Nothing was ever shown to Bob.
    expect((await gift(bob.token, { op: 'list', box: 'received' })).data.gifts).toEqual([]);
    expect((await gift(bob.token, { op: 'notifications' })).data.items).toEqual([]);
  });

  it('a tx whose GiftCreated has another ref (someone else\'s gift) is not this gift', async () => {
    const d = await gift(ada.token, draftBody());
    const tx = '0x' + '44'.repeat(32);
    evmCreate(tx, 10n, { sender: ada.evm, recipient: bob.evm, amount: 100_000_000n, expiry: d.data.sign.expiry, status: 1, ref: '0x' + 'ff'.repeat(32) });
    chain.block += 10n;
    expect((await gift(ada.token, { op: 'funding', giftId: d.data.giftId, tx })).data.gift.status).toBe('failed');
  });
});

describe('after funding, every change comes from the chain', () => {
  it('accepted: both told once; totals count it', async () => {
    const { giftId } = await fundedEvmGift();
    chain.block += 3n;
    await gift(bob.token, { op: 'sync', giftId });
    // Bob accepts on-chain; until confirmed, nothing changes.
    chain.evm.get(7n)!.status = 2;
    chain.evm.get(7n)!.atBlock = chain.block;
    expect((await gift(bob.token, { op: 'sync', giftId })).data.gift.status).toBe('pending');
    chain.block += 3n;
    expect((await gift(bob.token, { op: 'sync', giftId })).data.gift.status).toBe('redeemed');
    await gift(bob.token, { op: 'sync', giftId });
    expect((await gift(ada.token, { op: 'notifications' })).data.items.map((i: { kind: string }) => i.kind)).toEqual(expect.arrayContaining(['accepted']));
    expect((await gift(bob.token, { op: 'notifications' })).data.items.filter((i: { kind: string }) => i.kind === 'redeemed')).toHaveLength(1);
    expect((await gift(ada.token, { op: 'stats' })).data).toMatchObject({ sent: 1, sentUsdc: '100.00', pending: 0 });
    const h = await gift(ada.token, { op: 'get', giftId });
    expect(h.data.events.map((e: { kind: string }) => e.kind)).toEqual(['created', 'funded', 'accepted']);
  });

  it('a reported tx hash is shown only if it really succeeded against this gift', async () => {
    const { giftId } = await fundedEvmGift();
    chain.block += 3n;
    await gift(bob.token, { op: 'sync', giftId });
    chain.evm.get(7n)!.status = 3;
    chain.block += 5n;
    const fake = '0x' + '99'.repeat(32);
    const r = await gift(bob.token, { op: 'sync', giftId, tx: fake });
    expect(r.data.gift.status).toBe('declined');
    expect(r.data.gift.endTx).toBeNull();
  });

  it('expired: read as expired, both told once; refunded afterwards', async () => {
    const { giftId } = await fundedEvmGift();
    chain.block += 3n;
    await gift(ada.token, { op: 'sync', giftId });
    // Sessions last 7 days, so the gift's expiry (row and chain alike) is moved close instead of the clock moving far.
    const soon = NOW / 1000 + 60;
    await db.prepare('update gift_cards set expiry = ?').bind(soon).run();
    chain.evm.get(7n)!.expiry = soon;
    const later = soon * 1000 + 1;
    expect((await gift(ada.token, { op: 'sync', giftId }, later)).data.gift.status).toBe('expired');
    await gift(ada.token, { op: 'sync', giftId }, later);
    expect((await gift(ada.token, { op: 'notifications' }, later)).data.items.filter((i: { kind: string }) => i.kind === 'expired')).toHaveLength(1);
    expect((await gift(ada.token, { op: 'list', box: 'sent', status: 'expired' }, later)).data.gifts).toHaveLength(1);
    chain.evm.get(7n)!.status = 5;
    expect((await gift(ada.token, { op: 'sync', giftId }, later)).data.gift.status).toBe('refunded');
  });

  it('only the two parties can see a gift', async () => {
    const { giftId } = await fundedEvmGift();
    expect((await gift(eve.token, { op: 'get', giftId })).status).toBe(404);
    expect((await gift(eve.token, { op: 'sync', giftId })).status).toBe(404);
    expect((await gift(eve.token, { op: 'list' })).data.gifts).toEqual([]);
  });

  it('an RPC failure is "try again", never a status change', async () => {
    const { giftId } = await fundedEvmGift();
    chain.block += 3n;
    chain.down = true;
    const r = await gift(ada.token, { op: 'sync', giftId });
    expect(r.status).toBe(503);
    chain.down = false;
    expect((await gift(ada.token, { op: 'get', giftId })).data.gift.status).toBe('funding');
  });

  it('a chain reorganisation before the confirmed depth never shows a gift', async () => {
    const { giftId } = await fundedEvmGift();
    // The block with the create is dropped before it got deep enough.
    chain.evm.delete(7n);
    chain.receipts.clear();
    chain.block += 10n;
    expect((await gift(ada.token, { op: 'sync', giftId })).data.gift.status).toBe('funding');
    expect((await gift(bob.token, { op: 'list', box: 'received' })).data.gifts).toEqual([]);
  });

  it('the scheduled sweep records changes nobody reported', async () => {
    const { giftId } = await fundedEvmGift();
    chain.block += 3n;
    expect(await sweepGifts(db, ENV, NOW, fakeFetch)).toMatchObject({ checked: 1, updated: 1 });
    chain.evm.get(7n)!.status = 4;
    chain.block += 3n;
    await sweepGifts(db, ENV, NOW, fakeFetch);
    expect((await gift(ada.token, { op: 'get', giftId })).data.gift.status).toBe('cancelled');
  });
});

describe('Solana', () => {
  it('a finalized record that matches funds the gift; a mismatched one fails it', async () => {
    const d = await gift(ada.token, draftBody({ network: 'solana', senderAddress: ada.sol }));
    expect(d.status).toBe(200);
    const s = d.data.sign;
    expect(s.chainGiftId).toMatch(/^\d+$/);
    const pda = toBase58(new Uint8Array(32).fill(3));
    expect((await gift(ada.token, { op: 'funding', giftId: d.data.giftId, address: pda })).data.gift.status).toBe('funding');
    chain.sol.set(pda, await solRecord(ada.solKey, bob.solKey, BigInt(s.chainGiftId), 100_000_000n, s.expiry, 0, s.ref));
    expect((await gift(ada.token, { op: 'sync', giftId: d.data.giftId })).data.gift.status).toBe('pending');
    chain.sol.set(pda, await solRecord(ada.solKey, bob.solKey, BigInt(s.chainGiftId), 100_000_000n, s.expiry, 1, s.ref));
    expect((await gift(bob.token, { op: 'sync', giftId: d.data.giftId })).data.gift.status).toBe('redeemed');

    const d2 = await gift(ada.token, draftBody({ network: 'solana', senderAddress: ada.sol }));
    const pda2 = toBase58(new Uint8Array(32).fill(4));
    chain.sol.set(pda2, await solRecord(ada.solKey, bob.solKey, BigInt(d2.data.sign.chainGiftId), 1_000_000n, d2.data.sign.expiry, 0, d2.data.sign.ref));
    expect((await gift(ada.token, { op: 'funding', giftId: d2.data.giftId, address: pda2 })).data.gift.status).toBe('failed');
  });
});

describe('GiftCard on Arc only', async () => {
  const { networkViews } = await import('./_giftcard.js');
  const POLY = '0x8bed6801fef794922922326a805fbe0c9b4fd15a', ARC = '0x94aaafe735eefb3d858b98c8fb804e6f3a910fe8';
  it('keeps Polygon while Arc has no contract', () => {
    const v = networkViews({ GIFTCARD_CONTRACT_POLYGON: POLY } as never);
    expect(v.find((n) => n.key === 'polygon')?.enabled).toBe(true);
    expect(v.find((n) => n.key === 'arc')?.enabled).toBe(false);
  });
  it('offers Arc alone once it has a contract, with what a wallet needs to add it', () => {
    const v = networkViews({ GIFTCARD_CONTRACT_POLYGON: POLY, GIFTCARD_CONTRACT_ARC: ARC } as never);
    expect(v.map((n) => n.key)).toEqual(['arc']);
    expect(v[0]).toMatchObject({ chainId: 5042, usdc: '0x3600000000000000000000000000000000000000', enabled: true, maxUnits: '100000000' });
    expect(v[0]!.addParams?.nativeCurrency.symbol).toBe('USDC');
  });
  it('uses Arc Testnet on test settings', () => {
    const v = networkViews({ GIFTCARD_TESTNET: '1', GIFTCARD_CONTRACT_ARC: ARC } as never);
    expect(v).toHaveLength(1);
    expect(v[0]!.chainId).toBe(5042002);
  });
});
