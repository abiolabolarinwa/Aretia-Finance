/**
 * POST /api/sponsor: gas-free Solana trades. Aretia's fee-payer wallet pays the network fee (and the rent of a new token account) so a
 * wallet holding only USDC or USDT can trade; the same transaction pays Aretia back in that stablecoin. Owner decision 2026-12-10.
 *
 *   { op: 'terms' }                      -> { payer, mints, charge: { baseUnits, perAccountUnits } }   (public; prices in 6-decimal units)
 *   { op: 'send', tx }                   -> { signature }   a transaction the user has signed; checked, co-signed as fee payer, sent
 *   { op: 'cctp', tx }                   -> { signature }   a perps deposit from Solana through Circle, paid in full by Aretia (_sponsorCctp.ts)
 *   GET ?reclaim=1 (Bearer CRON_SECRET)  -> closes Circle's deposit records older than 5 days, returning their rent to the payer
 *
 * THE FEE PAYER IS A HOT WALLET, so nothing is signed unless every rule below holds (checkSponsored):
 *  - no address lookup tables (every account is visible), at most 2 signatures: the payer first, then the user, whose signature must verify;
 *  - the payer appears in no instruction at all, except as the funding account (first account) of an Associated Token Account create;
 *  - the priority fee is capped; the transaction carries a USDC/USDT transfer from the user to Aretia's fee wallet covering fee + rent;
 *  - the network's own simulation (with signatures checked) succeeds; a per-wallet and a daily total cap hold (D1 table sponsored_tx).
 * Off unless SOLANA_SPONSOR_SECRET (the fee payer's 64-byte secret key, base58) is set.
 */
import type * as Web3 from '@solana/web3.js';
import nacl from 'tweetnacl';
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';
import { bearerMatches } from './_secrets.js';
import type { D1Like } from './_d1Rest.js';
import { checkSponsoredCctp, RECLAIM_AFTER_MS, reclaimInstruction } from './_sponsorCctp.js';
import { buildCrossBuy, checkSignedBuy, COST_LAMPORTS, relayStatus } from './_crossBuy.js';
import { ARETIA_FEE_BPS } from '../src/swings/core/fee.js';

export interface SponsorEnv extends ProxyEnv {
  SOLANA_SPONSOR_SECRET?: string;
  SOLANA_RPC_URL?: string;
  /** Most lamports the fee payer may spend in a day (default 0.5 SOL). */
  SPONSOR_DAILY_LAMPORTS?: string;
  CRON_SECRET?: string;
  /** Sent to Relay for one-step buys across networks (api/_crossBuy.ts), when set. */
  RELAY_API_KEY?: string;
}
/** Gas-free deposits per wallet per day. */
const DEPOSITS_PER_WALLET_PER_DAY = 5;
export interface SponsorInput {
  method: string;
  origin: string | null;
  ip: string;
  body: unknown;
  db: D1Like | null;
  env: SponsorEnv;
  fetchImpl: typeof fetch;
  now: number;
}

export const FEE_WALLET = '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2';
export const STABLE_MINTS = ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'];
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
export const RENT_LAMPORTS = 2_039_280;
const BASE_FEE_LAMPORTS = 5_000;
/** Highest priority price the payer will fund, in micro-lamports per compute unit. */
export const MAX_CU_PRICE = 500_000;
const DEFAULT_CU_LIMIT = 200_000;
const MAX_CU_LIMIT = 1_400_000;
/** What Aretia charges on top of the cost, in dollars: a cent, plus 20% for the SOL price moving. */
const MARGIN_USD = 0.01;
const PRICE_SLACK = 1.2;
const PER_WALLET_PER_DAY = 40;
const DAY = 86_400_000;

const json = (status: number, data: unknown) => ({ status, body: JSON.stringify(data), headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

let solPrice: { at: number; usd: number } | null = null;
/** SOL in dollars from Hyperliquid's free public prices, kept a minute. */
export async function solUsd(fetchImpl: typeof fetch, now: number): Promise<number> {
  if (solPrice && now - solPrice.at < 60_000) return solPrice.usd;
  const res = await fetchImpl('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }), signal: AbortSignal.timeout(6000) });
  const usd = Number(((await res.json()) as Record<string, string>).SOL);
  if (!Number.isFinite(usd) || usd <= 0) throw new Error('no SOL price');
  solPrice = { at: now, usd };
  return usd;
}

/** Charge in 6-decimal stablecoin units for this many lamports of cost. */
export const chargeFor = (lamports: number, usd: number): bigint => BigInt(Math.ceil(((lamports / 1e9) * usd * PRICE_SLACK + MARGIN_USD) * 1e6));

export interface Checked {
  ok: boolean;
  reason?: string;
  user?: string;
  costLamports?: number;
  paidUnits?: bigint;
  paidMint?: string;
}

/** Every rule but the simulation and the caps. Pure apart from web3 maths. */
export function checkSponsored(web3: typeof Web3, tx: Web3.VersionedTransaction, payer: string, usd: number): Checked {
  const m = tx.message;
  const no = (reason: string): Checked => ({ ok: false, reason });
  // Lookup tables (owner 2026-12-19: Jupiter sells gas-free). Signers and programs are always in the static keys, so every rule below
  // still sees the fee payer wherever it is used; a table that named the payer again would be refused by the network (account loaded
  // twice), and the simulation runs before anything is signed. Accounts loaded from a table are never counted as the fee paid back.
  if ('addressTableLookups' in m && m.addressTableLookups.length > 4) return no('too many lookup tables');
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  if (m.header.numRequiredSignatures !== 2 || keys[0] !== payer) return no('the fee payer must be first of exactly two signers');
  const user = keys[1]!;
  if (user === payer) return no('the user cannot be the fee payer');
  const userSig = tx.signatures[1];
  if (!userSig || !nacl.sign.detached.verify(m.serialize(), userSig, m.staticAccountKeys[1]!.toBytes())) return no('the user has not signed it');
  const feeAtas = new Map(STABLE_MINTS.map((mint) => [web3.PublicKey.findProgramAddressSync([new web3.PublicKey(FEE_WALLET).toBuffer(), new web3.PublicKey(TOKEN_PROGRAM).toBuffer(), new web3.PublicKey(mint).toBuffer()], new web3.PublicKey(ATA_PROGRAM))[0].toBase58(), mint]));
  let creates = 0;
  let cuPrice = 0;
  let cuLimit = DEFAULT_CU_LIMIT;
  let limitSet = false;
  let paid = 0n;
  let paidMint: string | undefined;
  let paidLamports = 0n;
  for (const ix of m.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    const accounts = ix.accountKeyIndexes;
    const data = ix.data;
    if (accounts.includes(0)) {
      // The payer only ever funds a new associated token account (create = empty data or 0, idempotent = 1).
      if (program !== ATA_PROGRAM || accounts[0] !== 0 || accounts.indexOf(0, 1) !== -1 || data.length > 1 || (data.length === 1 && data[0]! > 1)) return no('the fee payer is used by an instruction');
      creates += 1;
      continue;
    }
    if (program === COMPUTE_BUDGET) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (data[0] === 2 && data.length >= 5) {
        cuLimit = view.getUint32(1, true);
        limitSet = true;
      }
      else if (data[0] === 3 && data.length >= 9) cuPrice = Number(view.getBigUint64(1, true));
      else return no('unexpected compute budget instruction');
      continue;
    }
    // A SOL transfer from the user to Aretia's fee wallet: the fee paid back in SOL, from what a sell for SOL gave.
    if (program === '11111111111111111111111111111111' && accounts.length >= 2 && data.length >= 12 && data[0] === 2 && data[1] === 0 && data[2] === 0 && data[3] === 0 && keys[accounts[0]!] === user && keys[accounts[1]!] === FEE_WALLET) {
      paidLamports += new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
      continue;
    }
    if (program === TOKEN_PROGRAM && accounts.length >= 3) {
      // transfer (3): source, destination, owner · transferChecked (12): source, mint, destination, owner
      const dest = data[0] === 3 ? keys[accounts[1]!] : data[0] === 12 ? keys[accounts[2]!] : undefined;
      const owner = data[0] === 3 ? keys[accounts[2]!] : data[0] === 12 ? keys[accounts[3]!] : undefined;
      if (dest && feeAtas.has(dest) && owner === user && data.length >= 9) {
        paid += new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(1, true);
        paidMint = feeAtas.get(dest);
      }
    }
  }
  if (cuPrice > MAX_CU_PRICE || cuLimit > MAX_CU_LIMIT) return no('the priority fee is above the cap');
  // Without a stated limit the network allows 200k units per instruction, so a priced transaction must state it.
  if (cuPrice > 0 && !limitSet) return no('a priority fee needs a compute limit');
  const costLamports = BASE_FEE_LAMPORTS * 2 + Math.ceil((cuPrice * cuLimit) / 1e6) + creates * RENT_LAMPORTS;
  const need = chargeFor(costLamports, usd) * 10n / 12n; // the page priced it up to a minute earlier: accept down to the price without the slack
  // In SOL: the cost itself plus half the margin (the page priced it up to a minute earlier).
  if (paidLamports > 0n && paid === 0n) {
    if (paidLamports < BigInt(costLamports + Math.floor(lamportsMargin(usd) / 2))) return no('the network fee is not paid back in SOL');
    return { ok: true, user, costLamports, paidUnits: paidLamports, paidMint: 'sol' };
  }
  if (paid < need) return no(`the network fee is not paid back (needs ${need} units of USDC/USDT)`);
  return { ok: true, user, costLamports, paidUnits: paid, paidMint };
}

function payerKeys(web3: typeof Web3, secret: string): Web3.Keypair | null {
  try {
    const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n = 0n;
    for (const c of secret.trim()) {
      const v = ALPHA.indexOf(c);
      if (v < 0) return null;
      n = n * 58n + BigInt(v);
    }
    const bytes = new Uint8Array(64);
    for (let i = 63; i >= 0; i--) {
      bytes[i] = Number(n & 255n);
      n >>= 8n;
    }
    return web3.Keypair.fromSecretKey(bytes);
  } catch {
    return null;
  }
}

async function rpc<T>(fetchImpl: typeof fetch, url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  const b = (await res.json()) as { result?: T; error?: { message?: string } };
  if (b.error) throw new Error(b.error.message ?? 'rpc error');
  return b.result as T;
}

/** The terms, made here on the server (the trade engine runs on the server too and cannot call /api/sponsor by a page address). */
export async function sponsorTermsFromEnv(env: { SOLANA_SPONSOR_SECRET?: string }, fetchImpl: typeof fetch, now: number): Promise<{ payer: string; feeWallet: string; mints: string[]; maxCuPrice: number; charge: { baseUnits: string; perAccountUnits: string } } | null> {
  if (!env.SOLANA_SPONSOR_SECRET) return null;
  try {
    const web3 = await import('@solana/web3.js');
    const payer = payerKeys(web3, env.SOLANA_SPONSOR_SECRET);
    if (!payer) return null;
    const usd = await solUsd(fetchImpl, now);
    return termsOf(payer.publicKey.toBase58(), usd);
  } catch {
    return null;
  }
}

/** The charge in SOL (sells for SOL, owner 2026-12-19): the cost, plus a cent at today's price. */
export const lamportsMargin = (usd: number): number => Math.ceil((MARGIN_USD / Math.max(usd, 1)) * 1e9);

function termsOf(payer: string, usd: number) {
  return { payer, feeWallet: FEE_WALLET, mints: STABLE_MINTS, maxCuPrice: MAX_CU_PRICE, lamports: { base: String(BASE_FEE_LAMPORTS * 2 + Math.ceil((MAX_CU_PRICE * 400_000) / 1e6) + lamportsMargin(usd)), perAccount: String(RENT_LAMPORTS) }, charge: { baseUnits: String(chargeFor(BASE_FEE_LAMPORTS * 2 + Math.ceil((MAX_CU_PRICE * 400_000) / 1e6), usd)), perAccountUnits: String(chargeFor(RENT_LAMPORTS, usd) - chargeFor(0, usd)) } };
}

export async function handleSponsor(input: SponsorInput & { auth?: string | null; reclaim?: boolean }) {
  if (input.method === 'GET' && input.reclaim) return reclaimRecords(input);
  if (input.method !== 'POST') return json(405, { error: 'method' });
  if (!isOriginAllowed(input.origin, input.env)) return json(403, { error: 'origin' });
  const secret = input.env.SOLANA_SPONSOR_SECRET;
  if (!secret || !input.db) return json(503, { error: 'not-configured' });
  const web3 = await import('@solana/web3.js');
  const payer = payerKeys(web3, secret);
  if (!payer) return json(503, { error: 'not-configured' });
  const body = (typeof input.body === 'object' && input.body !== null ? input.body : {}) as { op?: unknown; tx?: unknown };
  let usd: number;
  try {
    usd = await solUsd(input.fetchImpl, input.now);
  } catch {
    return json(503, { error: 'price', message: 'Gas-free trading is paused for a moment. Try again shortly.' });
  }
  if (body.op === 'terms') {
    return json(200, termsOf(payer.publicKey.toBase58(), usd));
  }
  if (typeof body.op === 'string' && body.op.startsWith('crossbuy-')) return crossBuy(input, web3, payer, usd, body as Record<string, unknown>);
  if ((body.op !== 'send' && body.op !== 'cctp') || typeof body.tx !== 'string' || body.tx.length > 2400) return json(400, { error: 'bad-request' });
  if (overLimit(`sponsor:${input.ip}`, input.now)) return json(429, { error: 'rate-limit', message: 'Too many trades at once. Wait a moment.' });
  let tx: Web3.VersionedTransaction;
  try {
    tx = web3.VersionedTransaction.deserialize(Uint8Array.from(atob(body.tx), (c) => c.charCodeAt(0)));
  } catch {
    return json(400, { error: 'bad-request' });
  }
  if (body.op === 'cctp') return sendCctp(input, web3, payer, tx);
  const c = checkSponsored(web3, tx, payer.publicKey.toBase58(), usd);
  if (!c.ok) return json(422, { error: 'refused', message: `Aretia could not pay the network fee for this trade: ${c.reason}.` });

  const since = input.now - DAY;
  const daily = Number(input.env.SPONSOR_DAILY_LAMPORTS ?? '') || 500_000_000;
  const row = (await input.db.prepare('select coalesce(sum(lamports), 0) as spent, sum(case when user = ? then 1 else 0 end) as mine from sponsored_tx where at > ?').bind(c.user, since).all<{ spent?: number; mine?: number }>()).results[0] ?? null;
  if (Number(row?.mine ?? 0) >= PER_WALLET_PER_DAY) return json(429, { error: 'wallet-cap', message: 'This wallet has used its gas-free trades for today. Add a little SOL to keep trading.' });
  if (Number(row?.spent ?? 0) + c.costLamports! > daily) return json(429, { error: 'daily-cap', message: 'Gas-free trading is full for today. Add a little SOL to trade now.' });

  tx.sign([payer]);
  const url = input.env.SOLANA_RPC_URL?.trim() || 'https://solana-rpc.publicnode.com';
  const wire = btoa(String.fromCharCode(...tx.serialize()));
  try {
    const sim = await rpc<{ value: { err: unknown } }>(input.fetchImpl, url, 'simulateTransaction', [wire, { encoding: 'base64', sigVerify: true, commitment: 'confirmed' }]);
    if (sim.value.err !== null) return json(422, { error: 'simulation', message: `The network would reject this trade (${JSON.stringify(sim.value.err).slice(0, 120)}). Nothing was sent.` });
    const signature = await rpc<string>(input.fetchImpl, url, 'sendTransaction', [wire, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }]);
    await input.db.prepare('insert into sponsored_tx (signature, user, lamports, paid_units, paid_mint, at) values (?, ?, ?, ?, ?, ?)').bind(signature, c.user, c.costLamports, String(c.paidUnits), c.paidMint ?? null, input.now).run();
    return json(200, { signature });
  } catch (e) {
    return json(502, { error: 'upstream', message: `The trade could not be sent: ${e instanceof Error ? e.message.slice(0, 120) : 'network error'}` });
  }
}

const rpcUrl = (env: SponsorEnv): string => env.SOLANA_RPC_URL?.trim() || 'https://solana-rpc.publicnode.com';

/** A gas-free perps deposit: checked, co-signed, simulated, sent, and its record kept for the rent to be reclaimed. */
async function sendCctp(input: SponsorInput, web3: typeof Web3, payer: Web3.Keypair, tx: Web3.VersionedTransaction) {
  const c = checkSponsoredCctp(web3, tx, payer.publicKey.toBase58());
  if (!c.ok) return json(422, { error: 'refused', message: `Aretia could not pay for this deposit: ${c.reason}.` });
  const db = input.db!;
  const since = input.now - DAY;
  const daily = Number(input.env.SPONSOR_DAILY_LAMPORTS ?? '') || 500_000_000;
  const row = (await db.prepare("select coalesce(sum(lamports), 0) as spent, sum(case when user = ? and paid_mint = 'cctp' then 1 else 0 end) as mine from sponsored_tx where at > ?").bind(c.user, since).all<{ spent?: number; mine?: number }>()).results[0] ?? null;
  if (Number(row?.mine ?? 0) >= DEPOSITS_PER_WALLET_PER_DAY) return json(429, { error: 'wallet-cap', message: 'This wallet has used its gas-free deposits for today. Add a little SOL to deposit now.' });
  if (Number(row?.spent ?? 0) + c.costLamports! > daily) return json(429, { error: 'daily-cap', message: 'Gas-free deposits are full for today. Add a little SOL to deposit now.' });
  tx.sign([payer]);
  const url = rpcUrl(input.env);
  const wire = btoa(String.fromCharCode(...tx.serialize()));
  try {
    const sim = await rpc<{ value: { err: unknown } }>(input.fetchImpl, url, 'simulateTransaction', [wire, { encoding: 'base64', sigVerify: true, commitment: 'confirmed' }]);
    if (sim.value.err !== null) return json(422, { error: 'simulation', message: `The network would reject this deposit (${JSON.stringify(sim.value.err).slice(0, 120)}). Nothing was sent.` });
    const signature = await rpc<string>(input.fetchImpl, url, 'sendTransaction', [wire, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }]);
    await db.prepare('insert into sponsored_tx (signature, user, lamports, paid_units, paid_mint, at) values (?, ?, ?, ?, ?, ?)').bind(signature, c.user, c.costLamports, '0', 'cctp', input.now).run();
    await db.prepare('insert into cctp_records (event, signature, at) values (?, ?, ?)').bind(c.event, signature, input.now).run();
    return json(200, { signature });
  } catch (e) {
    return json(502, { error: 'upstream', message: `The deposit could not be sent: ${e instanceof Error ? e.message.slice(0, 120) : 'network error'}` });
  }
}

/** The daily job: closes Circle's deposit records older than 5 days, so their rent returns to the fee payer. */
async function reclaimRecords(input: SponsorInput & { auth?: string | null }) {
  if (!bearerMatches(input.auth, input.env.CRON_SECRET?.trim())) return json(401, { error: 'unauthorized' });
  if (!input.env.SOLANA_SPONSOR_SECRET || !input.db) return json(503, { error: 'not-configured' });
  const web3 = await import('@solana/web3.js');
  const payer = payerKeys(web3, input.env.SOLANA_SPONSOR_SECRET);
  if (!payer) return json(503, { error: 'not-configured' });
  const due = (await input.db.prepare('select event, signature from cctp_records where reclaimed_at is null and at < ? order by at limit 10').bind(input.now - RECLAIM_AFTER_MS).all<{ event: string; signature: string }>()).results;
  const url = rpcUrl(input.env);
  const done: string[] = [];
  const skipped: string[] = [];
  for (const r of due) {
    try {
      const res = await input.fetchImpl(`https://iris-api.circle.com/v2/messages/5?transactionHash=${encodeURIComponent(r.signature)}`, { signal: AbortSignal.timeout(10_000) });
      const m = ((await res.json()) as { messages?: { status?: string; message?: string; attestation?: string }[] }).messages?.[0];
      if (m?.status !== 'complete' || !m.message || !m.attestation) {
        skipped.push(r.signature);
        continue;
      }
      const { blockhash } = (await rpc<{ value: { blockhash: string } }>(input.fetchImpl, url, 'getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
      const ix = reclaimInstruction(web3, payer.publicKey, new web3.PublicKey(r.event), m.attestation, m.message);
      const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message());
      tx.sign([payer]);
      await rpc<string>(input.fetchImpl, url, 'sendTransaction', [btoa(String.fromCharCode(...tx.serialize())), { encoding: 'base64', maxRetries: 3 }]);
      await input.db.prepare('update cctp_records set reclaimed_at = ? where event = ?').bind(input.now, r.event).run();
      done.push(r.signature);
    } catch {
      skipped.push(r.signature);
    }
  }
  return json(200, { reclaimed: done.length, skipped: skipped.length });
}

/** One-step buys across networks: build (quote), send, status. See api/_crossBuy.ts. */
async function crossBuy(input: SponsorInput, web3: typeof Web3, payer: Web3.Keypair, usd: number, body: Record<string, unknown>) {
  const url = rpcUrl(input.env);
  const secret = input.env.SOLANA_SPONSOR_SECRET!;
  const relayKey = input.env.RELAY_API_KEY?.trim() || undefined;
  if (body.op === 'crossbuy-status') {
    if (typeof body.requestId !== 'string' || !/^0x[0-9a-f]{64}$/i.test(body.requestId)) return json(400, { error: 'bad-request' });
    try {
      return json(200, { status: await relayStatus(input.fetchImpl, body.requestId, relayKey) });
    } catch {
      return json(200, { status: 'pending' });
    }
  }
  if (overLimit(`crossbuy:${input.ip}`, input.now)) return json(429, { error: 'rate-limit', message: 'Too many at once. Wait a moment.' });
  if (body.op === 'crossbuy-quote') {
    const str = (k: string): string => (typeof body[k] === 'string' ? (body[k] as string) : '');
    const units = /^[0-9]{1,15}$/.test(str('units')) ? BigInt(str('units')) : 0n;
    const token = str('token');
    if (!STABLE_MINTS.includes(str('mint')) || !/^0x[0-9a-fA-F]{40}$/.test(str('recipient')) || !/^0x[0-9a-fA-F]{40}$/.test(token)) return json(400, { error: 'bad-request' });
    try {
      const out = await buildCrossBuy(
        { user: str('user'), recipient: str('recipient'), chain: str('chain'), token, mint: str('mint'), units, coin: /^[0-9]{1,8}$/.test(str('coin')) ? BigInt(str('coin')) : 0n },
        { web3, payer, secret, relayKey, feeWallet: FEE_WALLET, feeBps: ARETIA_FEE_BPS, networkCharge: chargeFor(COST_LAMPORTS, usd), rpc: (m, p) => rpc(input.fetchImpl, url, m, p), fetchImpl: input.fetchImpl, now: input.now },
      );
      return out.ok ? json(200, out) : json(out.status, { error: 'quote', message: out.message });
    } catch {
      return json(502, { error: 'upstream', message: 'No price for this token right now. Try again in a moment.' });
    }
  }
  if (body.op !== 'crossbuy-send' || typeof body.tx !== 'string' || body.tx.length > 2400 || typeof body.ticket !== 'string' || body.ticket.length > 1000) return json(400, { error: 'bad-request' });
  let tx: Web3.VersionedTransaction;
  try {
    tx = web3.VersionedTransaction.deserialize(Uint8Array.from(atob(body.tx), (c) => c.charCodeAt(0)));
  } catch {
    return json(400, { error: 'bad-request' });
  }
  const c = await checkSignedBuy(web3, tx, body.ticket, secret, payer.publicKey.toBase58(), input.now);
  if (!c.ok) return json(422, { error: 'refused', message: `This buy could not be sent: ${c.reason}.` });
  const db = input.db!;
  const daily = Number(input.env.SPONSOR_DAILY_LAMPORTS ?? '') || 500_000_000;
  const row = (await db.prepare('select coalesce(sum(lamports), 0) as spent, sum(case when user = ? then 1 else 0 end) as mine from sponsored_tx where at > ?').bind(c.user, input.now - DAY).all<{ spent?: number; mine?: number }>()).results?.[0];
  if (Number(row?.mine ?? 0) >= PER_WALLET_PER_DAY) return json(429, { error: 'wallet-cap', message: 'This wallet has reached today’s limit. Try again tomorrow.' });
  if (Number(row?.spent ?? 0) + COST_LAMPORTS > daily) return json(429, { error: 'daily-cap', message: 'Buying is busy right now. Try again later.' });
  tx.sign([payer]);
  const wire = btoa(String.fromCharCode(...tx.serialize()));
  try {
    const sim = await rpc<{ value: { err: unknown } }>(input.fetchImpl, url, 'simulateTransaction', [wire, { encoding: 'base64', sigVerify: true, commitment: 'confirmed' }]);
    if (sim.value.err !== null) return json(422, { error: 'simulation', message: 'Your balance could not cover this buy. Nothing was spent.' });
    const signature = await rpc<string>(input.fetchImpl, url, 'sendTransaction', [wire, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }]);
    await db.prepare('insert into sponsored_tx (signature, user, lamports, paid_units, paid_mint, at) values (?, ?, ?, ?, ?, ?)').bind(signature, c.user, COST_LAMPORTS, '0', 'crossbuy', input.now).run();
    return json(200, { signature, requestId: c.requestId });
  } catch {
    return json(502, { error: 'upstream', message: 'The buy could not be sent. Nothing was spent.' });
  }
}
