/**
 * POST /api/giftcard: Aretia GiftCard records (docs/ARETIA_GIFTCARD.md). Signed in with an Aretia profile session (api/_profiles.ts).
 *
 *   { op: 'networks' }                                  the eight networks and which can be used now (public)
 *   { op: 'draft', recipient, network, amount, expiryDays, theme, message, senderAddress, recipientAddress? }
 *                                                       a gift row before anything is on-chain; answers the values to sign with
 *   { op: 'funding', giftId, tx? , address? }           the sender reports the create transaction (EVM hash; Solana record address)
 *   { op: 'sync', giftId, tx? }                         read the gift back from the chain now (either party; `tx` = the action's tx)
 *   { op: 'get', giftId }                               one gift, with its history
 *   { op: 'list', box, status?, before?, limit? }       sent / received / all, newest first, 20 at a time
 *   { op: 'stats' }                                     totals from confirmed gifts only
 *   { op: 'seen', giftId }                              the recipient has opened it (clears the home badge)
 *   { op: 'notifications', before? } / { op: 'read', ids } / { op: 'push-pending' }   (milestone 6)
 *
 * MONEY RULES. Nothing here moves or credits money. A row becomes funded, accepted, declined, cancelled or refunded ONLY when the
 * server reads that state back from the chain at a confirmed depth (api/_giftChain.ts); a page report is only a hint to look now.
 * Every query is scoped to gifts where the signed-in profile is the sender or the recipient. Off unless GIFTCARD_ENABLED=1.
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';
import { overBudget } from './_limits.js';
import { sessionSecret } from './_swingsAuth.js';
import type { D1Like } from './_d1Rest.js';
import { profileSession } from './_profiles.js';
import { ChainUnavailable, findEvmCreated, readEvmGift, readSolanaGift, type ChainGift, type Fetch } from './_giftChain.js';
import { HIDDEN_KEYS, ONLY_NETWORK, EXPIRY_DAYS, formatUsdc, isNetworkKey, capUnits, MESSAGE_MAX, MIN_UNITS, networkTable, THEMES, tierOf, type GiftNetwork, type GiftNetworkKey, type NetworkView } from '../src/giftcard/networks.js';
import { giftNotifications } from '../src/giftcard/notify.js';
import { CLAIM_TEXT, cancelInvite, checkInvite, claimInvite, createInvite, listInvites, markInviteSent, peekInvite } from './_giftInvites.js';

export interface GiftEnv extends ProxyEnv {
  SWINGS_SESSION_SECRET?: string;
  APP_ENV?: string;
  GIFTCARD_ENABLED?: string;
  GIFTCARD_TESTNET?: string;
  /** Largest gift in whole USDC (default 10,000; set lower only while a contract with a smaller maximum is live). */
  GIFTCARD_MAX_USDC?: string;
  [key: `GIFTCARD_CONTRACT_${string}`]: string | undefined;
  [key: `GIFTCARD_RPC_${string}`]: string | undefined;
}
export interface GiftInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip: string;
  body: unknown;
  db: D1Like;
  env: GiftEnv;
  now: number;
  fetchImpl: Fetch;
}
export interface GiftOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

type Row = Record<string, unknown>;
const json = (status: number, data: unknown, headers: Record<string, string>): GiftOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });
const obj = (v: unknown): Row => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

async function all(db: D1Like, sql: string, ...values: unknown[]): Promise<Row[]> {
  return (await db.prepare(sql).bind(...values).all<Row>()).results;
}
async function first(db: D1Like, sql: string, ...values: unknown[]): Promise<Row | null> {
  return (await all(db, sql, ...values))[0] ?? null;
}
async function run(db: D1Like, sql: string, ...values: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...values).run();
}

// ---- networks -----------------------------------------------------------------------------------------------------------------
const envKey = (k: GiftNetworkKey): string => k.toUpperCase();
export function networkViews(env: GiftEnv): NetworkView[] {
  const testnet = env.GIFTCARD_TESTNET === '1';
  const maxUnits = capUnits(testnet, env.GIFTCARD_MAX_USDC).toString();
  const views = networkTable(testnet).filter((n) => !HIDDEN_KEYS.includes(n.key)).map((n) => {
    const contract = str(env[`GIFTCARD_CONTRACT_${envKey(n.key)}`]) || null;
    const valid = contract !== null && (n.family === 'evm' ? /^0x[0-9a-fA-F]{40}$/.test(contract) : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(contract));
    const reason = n.blocked ?? (!n.usdc ? 'No native USDC here.' : !valid ? 'GiftCard is not deployed on this network yet.' : null);
    return { key: n.key, name: n.name, family: n.family, chainId: n.chainId, usdc: n.usdc, contract: valid ? contract : null, enabled: reason === null, reason, explorerTx: n.explorerTx, explorerAddress: n.explorerAddress, testnet, rpc: n.rpc[0]!, maxUnits, ...(n.addParams ? { addParams: n.addParams } : {}) };
  });
  // Arc only (owner, 2026-12-20): as soon as Arc has a contract, the other networks are no longer offered.
  return views.some((v) => v.key === ONLY_NETWORK && v.enabled) ? views.filter((v) => v.key === ONLY_NETWORK) : views;
}
function rpcUrls(env: GiftEnv, n: GiftNetwork): string[] {
  const own = str(env[`GIFTCARD_RPC_${envKey(n.key)}`]).split(',').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s));
  return own.length > 0 ? own : n.rpc;
}

// ---- views --------------------------------------------------------------------------------------------------------------------
/** What a person sees: the stored status, except a pending gift past its expiry reads "expired" (refundable). */
export function displayStatus(row: Row, now: number): string {
  if (row.status === 'pending' && now >= Number(row.expiry) * 1000) return 'expired';
  if (row.status === 'funding' || row.status === 'draft') return 'funding';
  return String(row.status);
}

async function people(db: D1Like, ids: string[]): Promise<Map<string, { username: string | null; displayName: string | null }>> {
  const out = new Map<string, { username: string | null; displayName: string | null }>();
  for (const id of [...new Set(ids)]) {
    const r = await first(db, 'select username, display_name from profiles where id = ?', id);
    out.set(id, { username: (r?.username as string | null) ?? null, displayName: (r?.display_name as string | null) ?? null });
  }
  return out;
}

function giftView(row: Row, me: string, now: number, who: Map<string, { username: string | null; displayName: string | null }>, nets: NetworkView[]): Row {
  const net = nets.find((n) => n.key === row.network);
  const link = (tx: unknown): string | null => (typeof tx === 'string' && tx && net ? net.explorerTx + tx + (net.testnet && net.key === 'solana' ? '?cluster=devnet' : '') : null);
  return {
    id: row.id,
    network: row.network,
    networkName: net?.name ?? row.network,
    role: row.sender_profile === me ? 'sender' : 'recipient',
    sender: { ...who.get(String(row.sender_profile)), address: row.sender_address },
    recipient: { ...who.get(String(row.recipient_profile)), address: row.recipient_address },
    amountUnits: String(row.amount_units),
    amount: formatUsdc(String(row.amount_units)),
    theme: row.theme,
    message: row.message,
    expiry: Number(row.expiry) * 1000,
    status: displayStatus(row, now),
    chainGiftId: row.chain_gift_id ?? null,
    chainAddress: row.chain_address ?? null,
    ref: row.ref,
    createdAt: Number(row.created_at),
    fundedAt: row.funded_at === null ? null : Number(row.funded_at),
    endedAt: row.ended_at === null ? null : Number(row.ended_at),
    createTx: row.create_tx ?? null,
    createTxUrl: link(row.create_tx),
    endTx: row.end_tx ?? null,
    endTxUrl: link(row.end_tx),
    seen: row.recipient_seen_at !== null,
  };
}

async function viewsOf(db: D1Like, rows: Row[], me: string, now: number, nets: NetworkView[]): Promise<Row[]> {
  const who = await people(db, rows.flatMap((r) => [String(r.sender_profile), String(r.recipient_profile)]));
  return rows.map((r) => giftView(r, me, now, who, nets));
}

// ---- the chain is the record: sync ------------------------------------------------------------------------------------------
const KIND_OF: Record<string, string> = { pending: 'funded', redeemed: 'accepted', declined: 'declined', cancelled: 'cancelled', refunded: 'refunded' };

/** Records one confirmed change once, and its notifications (milestone 6). */
async function record(db: D1Like, row: Row, kind: string, tx: string | null, now: number): Promise<void> {
  const fresh = await all(db, 'insert into gift_card_events (gift_id, kind, tx, at) values (?, ?, ?, ?) on conflict (gift_id, kind) do nothing returning id', row.id, kind, tx, now);
  if (fresh.length === 0) return; // already recorded: never notify twice
  const who = await people(db, [String(row.sender_profile), String(row.recipient_profile)]);
  for (const n of giftNotifications(kind, { amount: formatUsdc(String(row.amount_units)), sender: who.get(String(row.sender_profile))!, recipient: who.get(String(row.recipient_profile))!, senderProfile: String(row.sender_profile), recipientProfile: String(row.recipient_profile) })) {
    await run(db, 'insert into gift_card_notifications (profile_id, gift_id, kind, title, body, created_at) values (?, ?, ?, ?, ?, ?) on conflict (profile_id, gift_id, kind) do nothing', n.profile, row.id, n.kind, n.title, n.body, now);
  }
}

/** Checks that what the chain holds is exactly the gift this row describes. */
function matches(row: Row, g: ChainGift): boolean {
  const lower = row.network !== 'solana';
  const eq = (a: unknown, b: string): boolean => (lower ? String(a).toLowerCase() === b.toLowerCase() : String(a) === b);
  return eq(row.sender_address, g.sender) && eq(row.recipient_address, g.recipient) && g.amount === BigInt(String(row.amount_units)) && g.expiry === Number(row.expiry) && g.ref.toLowerCase() === String(row.ref).toLowerCase();
}

/** Whether a reported action transaction really succeeded and touched this gift (so its hash may be shown). */
async function txTouches(net: GiftNetwork, urls: string[], view: NetworkView, row: Row, tx: string, fetchImpl: Fetch): Promise<boolean> {
  const call = async (method: string, params: unknown[]): Promise<unknown> => {
    for (const url of urls) {
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        const b = (await r.json()) as { result?: unknown };
        if (b.result !== undefined) return b.result;
      } catch {
        // next
      }
    }
    return null;
  };
  if (net.family === 'evm') {
    if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return false;
    const rc = (await call('eth_getTransactionReceipt', [tx])) as { status?: string; logs?: { address: string; topics: string[] }[] } | null;
    const id = '0x' + BigInt(String(row.chain_gift_id)).toString(16).padStart(64, '0');
    return rc?.status === '0x1' && (rc.logs ?? []).some((l) => l.address.toLowerCase() === String(view.contract).toLowerCase() && l.topics[1]?.toLowerCase() === id);
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(tx)) return false;
  const t = (await call('getTransaction', [tx, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 }])) as { meta?: { err?: unknown }; transaction?: { message?: { accountKeys?: string[] } } } | null;
  return Boolean(t && t.meta && t.meta.err === null && t.transaction?.message?.accountKeys?.includes(String(row.chain_address)));
}

export type SyncResult = 'updated' | 'unchanged' | 'not-final';

/** Reads one gift back from its chain and brings the row in line. Throws ChainUnavailable when the chain cannot be read. */
export async function syncGift(db: D1Like, env: GiftEnv, row: Row, now: number, fetchImpl: Fetch, actionTx: string | null = null): Promise<SyncResult> {
  const net = networkTable(env.GIFTCARD_TESTNET === '1').find((n) => n.key === row.network);
  const view = networkViews(env).find((n) => n.key === row.network);
  if (!net || !view?.contract) return 'unchanged';
  const urls = rpcUrls(env, net);
  let chain: ChainGift | null;
  let chainId = row.chain_gift_id === null || row.chain_gift_id === undefined ? null : String(row.chain_gift_id);

  if (row.status === 'draft') return 'unchanged';
  let funded = false;
  if (row.status === 'funding') {
    if (net.family === 'evm') {
      const found = await findEvmCreated(net, urls, view.contract, String(row.create_tx), String(row.ref), fetchImpl);
      if (found.kind === 'not-final') return 'not-final';
      if (found.kind !== 'found') {
        await run(db, "update gift_cards set status = 'failed', updated_at = ? where id = ? and status = 'funding'", now, row.id);
        await record(db, row, 'failed', String(row.create_tx), now);
        return 'updated';
      }
      chainId = found.id.toString();
      chain = await readEvmGift(net, urls, view.contract, found.id, fetchImpl, now);
      if (!chain) return 'not-final';
    } else {
      chain = await readSolanaGift(net, urls, view.contract, String(row.chain_address), fetchImpl);
      if (!chain) return 'not-final';
      if (chain.id?.toString() !== chainId) return 'unchanged';
    }
    if (!matches(row, chain)) {
      await run(db, "update gift_cards set status = 'failed', updated_at = ? where id = ? and status = 'funding'", now, row.id);
      await record(db, row, 'failed', row.create_tx as string | null, now);
      return 'updated';
    }
    await run(db, "update gift_cards set status = 'pending', chain_gift_id = ?, funded_at = ?, updated_at = ? where id = ? and status = 'funding'", chainId, now, now, row.id);
    await record(db, row, 'funded', row.create_tx as string | null, now);
    row = { ...row, status: 'pending', chain_gift_id: chainId };
    funded = true;
  } else if (row.status === 'pending' || row.status === 'declined') {
    chain = net.family === 'evm' ? await readEvmGift(net, urls, view.contract, BigInt(chainId ?? '0'), fetchImpl, now) : await readSolanaGift(net, urls, view.contract, String(row.chain_address), fetchImpl);
    if (!chain || !matches(row, chain)) return 'unchanged';
  } else {
    return 'unchanged';
  }

  let changed = funded;
  if (chain.status !== row.status) {
    const ended = chain.status === 'declined' ? null : now;
    const tx = actionTx && (await txTouches(net, urls, view, row, actionTx, fetchImpl)) ? actionTx : null;
    await run(db, 'update gift_cards set status = ?, ended_at = coalesce(?, ended_at), end_tx = coalesce(?, end_tx), updated_at = ? where id = ?', chain.status, ended, tx, now, row.id);
    // A refund after a decline is still recorded as refunded; a decline then refund gives both events.
    await record(db, row, KIND_OF[chain.status]!, tx, now);
    changed = true;
  } else if (chain.status === 'pending' && now >= chain.expiry * 1000) {
    await record(db, row, 'expired', null, now);
  }
  return changed ? 'updated' : 'unchanged';
}

// ---- input checks -----------------------------------------------------------------------------------------------------------
export function cleanMessage(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  // Control characters other than newline and tab, and invisible formatting (bidi overrides), are refused.
  if ([...raw].some((c) => (c < ' ' && c !== '\n' && c !== '\r' && c !== '\t') || c === '\u007f') || /\p{Cf}/u.test(raw)) return null;
  const s = raw.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return [...s].length > MESSAGE_MAX ? null : s;
}
const randomU64 = (): bigint => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return b.reduce((n, x) => (n << 8n) | BigInt(x), 0n) & ((1n << 63n) - 1n);
};
const randomRef = (): string => '0x' + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---- handler ----------------------------------------------------------------------------------------------------------------
export async function handleGift(input: GiftInput): Promise<GiftOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type, authorization';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return json(405, { error: 'method' }, { ...headers, allow: 'POST, OPTIONS' });
  if (!allowed) return json(403, { error: 'origin' }, headers);
  if (input.env.GIFTCARD_ENABLED !== '1') return json(503, { error: 'off', message: 'GiftCard is not open yet.' }, headers);
  const secret = sessionSecret(input.env);
  if (!secret) return json(503, { error: 'not-configured', message: 'GiftCard is not set up on this server yet.' }, headers);
  if (overLimit(`gift:${input.ip}`, input.now)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
  const body = obj(input.body);
  const op = body.op;
  const db = input.db;
  const nets = networkViews(input.env);
  const { now } = input;

  if (op === 'networks') return json(200, { networks: nets }, headers);
  // An invite link, shown to a friend who has not signed in yet: who it is from and what it is. No addresses.
  if (op === 'invite-peek') {
    try {
      const v = await peekInvite(db, body.code, now);
      return v ? json(200, { invite: v }, headers) : json(404, { error: 'missing', message: CLAIM_TEXT.missing }, headers);
    } catch {
      return json(502, { error: 'database', message: 'GiftCard is not available right now.' }, headers);
    }
  }

  let me: string;
  try {
    const s = await profileSession(secret, input.authorization, now, db);
    if (!s) return json(401, { error: 'session', message: 'Sign in again to continue.' }, headers);
    me = s.profileId;
  } catch {
    return json(502, { error: 'database', message: 'GiftCard is not available right now.' }, headers);
  }

  const mine = async (id: unknown): Promise<Row | null> => (typeof id === 'string' && id.length <= 64 ? first(db, 'select * from gift_cards where id = ? and (sender_profile = ? or recipient_profile = ?)', id, me, me) : null);
  const chainDown = (e: unknown): GiftOutput => json(503, { error: 'chain', message: e instanceof ChainUnavailable ? `${e.message} Your gift is safe on-chain; try again in a moment.` : 'The network could not be read. Try again in a moment.' }, headers);

  try {
    if (op === 'invite-create') {
      if (overBudget(`giftinvite:${me}`, now, 20, 3_600_000)) return json(429, { error: 'rate-limit', message: 'Too many invites made in the last hour.' }, headers);
      const maxU = nets.reduce((m, n) => (n.maxUnits && BigInt(n.maxUnits) > m ? BigInt(n.maxUnits) : m), 0n) || 10_000_000_000n;
      const bad = checkInvite(body.amountUnits, body.theme, body.message, maxU);
      if (bad) return json(400, { error: 'invalid', message: bad }, headers);
      const invite = await createInvite(db, me, { amountUnits: body.amountUnits as string, theme: body.theme as string, message: body.message as string }, now);
      return json(200, { invite }, headers);
    }
    if (op === 'invite-list') return json(200, { invites: await listInvites(db, me, now) }, headers);
    if (op === 'invite-cancel') return (await cancelInvite(db, me, body.code, now)) ? json(200, { ok: true }, headers) : json(409, { error: 'closed', message: CLAIM_TEXT.closed }, headers);
    if (op === 'invite-claim') {
      const r = await claimInvite(db, me, body.code, now);
      return r.ok ? json(200, { invite: r.invite }, headers) : json(409, { error: r.reason, message: CLAIM_TEXT[r.reason] }, headers);
    }
    if (op === 'invite-sent') {
      if (typeof body.giftId === 'string' && body.giftId.length <= 64) await markInviteSent(db, me, body.code, body.giftId, now);
      return json(200, { ok: true }, headers);
    }
    if (op === 'draft') {
      if (overBudget(`giftdraft:${me}`, now, 30, 3_600_000)) return json(429, { error: 'rate-limit', message: 'Too many gifts started in the last hour.' }, headers);
      const network = body.network;
      if (!isNetworkKey(network)) return json(400, { error: 'network' }, headers);
      const view = nets.find((n) => n.key === network)!;
      if (!view.enabled) return json(400, { error: 'network', message: view.reason }, headers);
      const amountText = str(body.amount);
      if (!/^\d{1,12}$/.test(amountText)) return json(400, { error: 'amount', message: 'Enter an amount.' }, headers);
      const units = BigInt(amountText);
      const cap = BigInt(view.maxUnits);
      if (units < MIN_UNITS || units > cap) return json(400, { error: 'amount', message: `Gifts are between ${formatUsdc(MIN_UNITS)} and ${formatUsdc(cap)} USDC for now.` }, headers);
      const days = Number(body.expiryDays);
      if (!(EXPIRY_DAYS as readonly number[]).includes(days)) return json(400, { error: 'expiry' }, headers);
      if (typeof body.theme !== 'string' || !(THEMES as readonly string[]).includes(body.theme)) return json(400, { error: 'theme' }, headers);
      const tier = tierOf(body.theme);
      if (tier && units !== BigInt(tier.usd) * 1_000_000n) return json(400, { error: 'theme', message: `The ${tier.name} card is for exactly ${tier.usd.toLocaleString('en-US')} USDC.` }, headers);
      const message = cleanMessage(body.message);
      if (message === null) return json(400, { error: 'message', message: `Use up to ${MESSAGE_MAX} ordinary characters.` }, headers);
      // The sender pays from the wallet connected in their browser. It need not be on their profile (owner, 2026-12-25: a wallet
      // already on another profile blocked the gift): the gift is only recorded once the chain shows it came from this address.
      const senderAddress = str(body.senderAddress);
      const okAddress = view.family === 'evm' ? /^0x[0-9a-fA-F]{40}$/.test(senderAddress) : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(senderAddress);
      if (!okAddress) return json(400, { error: 'sender-wallet', message: 'That is not a wallet address on this network.' }, headers);
      // The recipient: an Aretia username, resolved here to a proven wallet of theirs on this family.
      const uname = str(body.recipient).replace(/^@/, '').toLowerCase();
      const rp = await first(db, "select id from profiles where username = ? and status = 'active'", uname);
      if (!rp) return json(404, { error: 'recipient', message: 'No Aretia user has that username.' }, headers);
      if (rp.id === me) return json(400, { error: 'recipient', message: 'You cannot send a gift to yourself.' }, headers);
      const wallets = await all(db, 'select address, address_norm from profile_wallets where profile_id = ? and network = ? order by verified_at', rp.id, view.family);
      const wanted = str(body.recipientAddress);
      const rw = wanted ? wallets.find((w) => w.address_norm === (view.family === 'evm' ? wanted.toLowerCase() : wanted)) : wallets[0];
      if (!rw) return json(400, { error: 'recipient-wallet', message: `@${uname} has no ${view.family === 'evm' ? 'Ethereum-style' : 'Solana'} wallet on Aretia yet.` }, headers);
      const id = crypto.randomUUID();
      const ref = randomRef();
      const expiry = Math.floor(now / 1000) + days * 86_400;
      const chainGiftId = view.family === 'solana' ? randomU64().toString() : null;
      await run(db, 'insert into gift_cards (id, network, chain_gift_id, ref, sender_profile, recipient_profile, sender_address, recipient_address, amount_units, theme, message, expiry, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, network, chainGiftId, ref, me, rp.id, senderAddress, rw.address, units.toString(), body.theme, message, expiry, now, now);
      return json(200, { giftId: id, sign: { network, family: view.family, chainId: view.chainId, contract: view.contract, usdc: view.usdc, recipient: rw.address, sender: senderAddress, amountUnits: units.toString(), expiry, ref, chainGiftId } }, headers);
    }

    if (op === 'funding') {
      const row = await mine(body.giftId);
      if (!row || row.sender_profile !== me) return json(404, { error: 'not-found' }, headers);
      if (row.status !== 'draft' && row.status !== 'funding') return json(409, { error: 'state', message: 'This gift is already on-chain.' }, headers);
      const family = nets.find((n) => n.key === row.network)?.family;
      if (family === 'evm') {
        const tx = str(body.tx);
        if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return json(400, { error: 'tx' }, headers);
        await run(db, "update gift_cards set status = 'funding', create_tx = ?, updated_at = ? where id = ?", tx, now, row.id);
      } else {
        const address = str(body.address);
        const tx = str(body.tx);
        if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return json(400, { error: 'address' }, headers);
        await run(db, "update gift_cards set status = 'funding', chain_address = ?, create_tx = ?, updated_at = ? where id = ?", address, /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(tx) ? tx : null, now, row.id);
      }
      await record(db, row, 'created', str(body.tx) || null, now);
      const fresh = (await mine(row.id))!;
      let result: SyncResult = 'not-final';
      try {
        result = await syncGift(db, input.env, fresh, now, input.fetchImpl);
      } catch {
        // stays "funding"; the page asks again
      }
      const [v] = await viewsOf(db, [(await mine(row.id))!], me, now, nets);
      return json(200, { gift: v, result }, headers);
    }

    if (op === 'sync') {
      const row = await mine(body.giftId);
      if (!row) return json(404, { error: 'not-found' }, headers);
      if (overBudget(`giftsync:${me}`, now, 60)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
      let result: SyncResult;
      try {
        result = await syncGift(db, input.env, row, now, input.fetchImpl, str(body.tx) || null);
      } catch (e) {
        return chainDown(e);
      }
      const [v] = await viewsOf(db, [(await mine(row.id))!], me, now, nets);
      return json(200, { gift: v, result }, headers);
    }

    if (op === 'get') {
      const row = await mine(body.giftId);
      if (!row || (row.recipient_profile === me && row.sender_profile !== me && ['draft', 'funding', 'failed'].includes(String(row.status)))) return json(404, { error: 'not-found' }, headers);
      const [v] = await viewsOf(db, [row], me, now, nets);
      const events = await all(db, 'select kind, tx, at from gift_card_events where gift_id = ? order by at, id', row.id);
      return json(200, { gift: v, events }, headers);
    }

    if (op === 'list') {
      const box = body.box === 'sent' || body.box === 'received' ? body.box : 'all';
      const limit = Math.min(Math.max(Number(body.limit) || 20, 1), 50);
      const before = Number.isFinite(Number(body.before)) && Number(body.before) > 0 ? Number(body.before) : Number.MAX_SAFE_INTEGER;
      const filter = typeof body.status === 'string' ? body.status : 'all';
      const where: string[] = ['created_at < ?'];
      const vals: unknown[] = [before];
      // Recipients never see a gift before it is funded; senders see their own drafts' outcome, but not bare drafts.
      const sent = "(sender_profile = ? and status != 'draft')";
      const received = "(recipient_profile = ? and status not in ('draft','funding','failed'))";
      if (box === 'sent') {
        where.push(sent);
        vals.push(me);
      } else if (box === 'received') {
        where.push(received);
        vals.push(me);
      } else {
        where.push(`(${sent} or ${received})`);
        vals.push(me, me);
      }
      const nowS = Math.floor(now / 1000);
      const byStatus: Record<string, string> = {
        pending: `status = 'pending' and expiry > ${nowS}`,
        expired: `status = 'pending' and expiry <= ${nowS}`,
        accepted: "status = 'redeemed'",
        redeemed: "status = 'redeemed'",
        declined: "status = 'declined'",
        refunded: "status = 'refunded'",
        cancelled: "status = 'cancelled'",
      };
      if (byStatus[filter]) where.push(byStatus[filter]!);
      const rows = await all(db, `select * from gift_cards where ${where.join(' and ')} order by created_at desc limit ?`, ...vals, limit + 1);
      const page = rows.slice(0, limit);
      return json(200, { gifts: await viewsOf(db, page, me, now, nets), next: rows.length > limit ? Number(page.at(-1)!.created_at) : null }, headers);
    }

    if (op === 'stats') {
      const rows = await all(db, "select sender_profile, recipient_profile, status, amount_units, expiry, recipient_seen_at from gift_cards where (sender_profile = ? or recipient_profile = ?) and status not in ('draft','funding','failed')", me, me);
      let sent = 0, received = 0, pending = 0, unseen = 0;
      let sentUnits = 0n, receivedUnits = 0n;
      const nowS = now / 1000;
      for (const r of rows) {
        const isSender = r.sender_profile === me;
        const open = r.status === 'pending' && Number(r.expiry) > nowS;
        if (isSender) {
          sent++;
          if (r.status === 'redeemed') sentUnits += BigInt(String(r.amount_units));
        } else {
          received++;
          if (r.status === 'redeemed') receivedUnits += BigInt(String(r.amount_units));
          if (open && r.recipient_seen_at === null) unseen++;
        }
        if (open) pending++;
      }
      return json(200, { sent, received, pending, unseen, sentUsdc: formatUsdc(sentUnits), receivedUsdc: formatUsdc(receivedUnits), basis: 'Confirmed on-chain gifts. Sent and received totals count accepted gifts only.' }, headers);
    }

    if (op === 'seen') {
      const row = await mine(body.giftId);
      if (!row || row.recipient_profile !== me) return json(404, { error: 'not-found' }, headers);
      await run(db, 'update gift_cards set recipient_seen_at = coalesce(recipient_seen_at, ?) where id = ?', now, row.id);
      return json(200, { ok: true }, headers);
    }

    if (op === 'notifications') {
      const before = Number(body.before) > 0 ? Number(body.before) : Number.MAX_SAFE_INTEGER;
      const items = await all(db, 'select id, gift_id as giftId, kind, title, body, created_at as createdAt, read_at as readAt from gift_card_notifications where profile_id = ? and created_at < ? order by created_at desc, id desc limit 30', me, before);
      const unread = await first(db, 'select count(*) as n from gift_card_notifications where profile_id = ? and read_at is null', me);
      return json(200, { items, unread: Number(unread?.n ?? 0) }, headers);
    }

    if (op === 'read') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is number => Number.isInteger(x)).slice(0, 100) : [];
      if (body.all === true) await run(db, 'update gift_card_notifications set read_at = ? where profile_id = ? and read_at is null', now, me);
      for (const id of ids) await run(db, 'update gift_card_notifications set read_at = coalesce(read_at, ?) where id = ? and profile_id = ?', now, id, me);
      return json(200, { ok: true }, headers);
    }
  } catch {
    return json(502, { error: 'database', message: 'GiftCard is not available right now.' }, headers);
  }
  return json(400, { error: 'bad-request', message: 'Unknown operation.' }, headers);
}

/**
 * The scheduled pass (milestone 6 cron): re-reads every gift still in motion (funding, pending, declined) from its chain, so a
 * change made outside Aretia, or a page that closed before reporting, is still recorded and notified. At most `limit` per run.
 */
export async function sweepGifts(db: D1Like, env: GiftEnv, now: number, fetchImpl: Fetch, limit = 50): Promise<{ checked: number; updated: number; failed: number }> {
  const rows = await all(db, "select * from gift_cards where status in ('funding','pending','declined') order by updated_at limit ?", limit);
  let updated = 0, failed = 0;
  for (const r of rows) {
    try {
      if ((await syncGift(db, env, r, now, fetchImpl)) === 'updated') updated++;
      else await run(db, 'update gift_cards set updated_at = ? where id = ?', now, r.id);
    } catch {
      failed++;
    }
  }
  return { checked: rows.length, updated, failed };
}
