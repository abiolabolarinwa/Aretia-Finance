/**
 * One-step buys across networks (owner, 2026-12-11): "deposit once, buy any token". Money held as USDC/USDT on Solana buys a token on
 * Ethereum, BNB Chain, Polygon or Base in ONE signature, and the person pays for everything out of the amount they typed:
 *
 *   amount typed  =  Aretia fee (ARETIA_FEE_BPS)  +  Solana network fee (paid by Aretia's fee payer, charged back in the same coin)
 *                 +  what goes to Relay, whose quote already takes its own fee and the destination network's gas out of what arrives.
 *
 * The person sees only "$100 -> N tokens". Underneath, THIS SERVER builds the whole Solana transaction itself (the stablecoin transfer
 * to Aretia's fee wallet, then Relay's deposit instruction) with Aretia's fee payer, and hands it out with a ticket: an HMAC over the
 * exact message bytes. On send, nothing is co-signed unless the message is byte for byte the one built here, unexpired, and signed by
 * the person. Off unless SOLANA_SPONSOR_SECRET is set (api/_sponsor.ts); RELAY_API_KEY is sent to Relay when set.
 */
import type * as Web3 from '@solana/web3.js';
import nacl from 'tweetnacl';

export const RELAY_API = 'https://api.relay.link';
/** Relay's Solana depositor program: the only program besides compute budget and the token transfer that a built buy may call. */
export const RELAY_PROGRAM = '99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2';
export const RELAY_SOLANA_ID = 792703809;
// Arc (owner 2026-12-24): Solana USDC to the person's own USDC on Arc, to pay for a GiftCard.
export const DEST_CHAINS: Record<string, number> = { ethereum: 1, bnb: 56, polygon: 137, base: 8453, robinhood: 4663, arc: 5042 };
export const NATIVE_EVM = '0x0000000000000000000000000000000000000000';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
/** Smallest and largest buy, in 6-decimal stablecoin units ($2 and $10,000). */
export const MIN_UNITS = 2_000_000n;
export const MAX_UNITS = 10_000_000_000n;
export const CU_LIMIT = 300_000;
export const CU_PRICE = 50_000;
/** What the fee payer spends: two signatures and the priority fee. */
export const COST_LAMPORTS = 5_000 * 2 + Math.ceil((CU_PRICE * CU_LIMIT) / 1e6);
/** A built buy must be signed and sent within this long. */
export const TICKET_MS = 90_000;

const enc = new TextEncoder();
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer | Uint8Array): string => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

/** Splits what the person typed into Aretia's fee, the network fee charge and what is left to buy with. Pure. */
export function splitAmount(units: bigint, feeBps: number, networkCharge: bigint): { fee: bigint; network: bigint; net: bigint } {
  const fee = (units * BigInt(feeBps)) / 10_000n;
  const net = units - fee - networkCharge;
  return { fee, network: networkCharge, net };
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`aretia-crossbuy:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
/** Compares two hex strings in time that does not depend on where they differ. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const sha = async (b: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', b as BufferSource));

/** A ticket pins the exact message, who it is for, the time limit and Relay's request id. */
export async function makeTicket(secret: string, message: Uint8Array, user: string, requestId: string, exp: number): Promise<string> {
  const body = JSON.stringify({ h: await sha(message), u: user, r: requestId, e: exp });
  return `${b64(enc.encode(body))}.${await hmac(secret, body)}`;
}
export async function readTicket(secret: string, ticket: string, now: number): Promise<{ h: string; u: string; r: string; e: number } | null> {
  const [p, sig] = ticket.split('.');
  if (!p || !sig) return null;
  let body: string;
  try {
    body = new TextDecoder().decode(unb64(p));
  } catch {
    return null;
  }
  if (!sameHex(await hmac(secret, body), sig)) return null;
  try {
    const t = JSON.parse(body) as { h: string; u: string; r: string; e: number };
    return typeof t.e === 'number' && t.e >= now ? t : null;
  } catch {
    return null;
  }
}

const ata = (web3: typeof Web3, owner: Web3.PublicKey, mint: Web3.PublicKey): Web3.PublicKey =>
  web3.PublicKey.findProgramAddressSync([owner.toBytes(), new web3.PublicKey(TOKEN_PROGRAM).toBytes(), mint.toBytes()], new web3.PublicKey(ATA_PROGRAM))[0];

function computeBudget(web3: typeof Web3): Web3.TransactionInstruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, CU_LIMIT, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, BigInt(CU_PRICE), true);
  const id = new web3.PublicKey(COMPUTE_BUDGET);
  return [new web3.TransactionInstruction({ programId: id, keys: [], data: limit as unknown as Buffer }), new web3.TransactionInstruction({ programId: id, keys: [], data: price as unknown as Buffer })];
}

function transferChecked(web3: typeof Web3, from: Web3.PublicKey, mint: Web3.PublicKey, to: Web3.PublicKey, owner: Web3.PublicKey, units: bigint): Web3.TransactionInstruction {
  const data = new Uint8Array(10);
  data[0] = 12;
  new DataView(data.buffer).setBigUint64(1, units, true);
  data[9] = 6;
  return new web3.TransactionInstruction({
    programId: new web3.PublicKey(TOKEN_PROGRAM),
    keys: [
      { pubkey: from, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: to, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: data as unknown as Buffer,
  });
}

/** Relay sends instruction data as hex (as seen 2026-12-11); base64 is accepted too. */
export const relayData = (d: string): Uint8Array =>
  /^[0-9a-f]*$/i.test(d) && d.length % 2 === 0 ? Uint8Array.from((d.match(/../g) ?? []).map((x) => parseInt(x, 16))) : unb64(d);

interface RelayIx {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}
export interface RelayQuote {
  requestId?: string;
  steps?: { id?: string; items?: { data?: { instructions?: RelayIx[]; addressLookupTableAddresses?: string[] } }[] }[];
  details?: { currencyGasTopup?: { amountUsd?: string }; currencyOut?: { minimumAmount?: string; amount?: string; amountFormatted?: string; amountUsd?: string; currency?: { symbol?: string; decimals?: number } }; timeEstimate?: number };
}

/** Relay's deposit must be only Relay's program, must not touch the fee payer, and must have the person as its one signer. Pure. */
export function checkRelayInstructions(ixs: readonly RelayIx[], user: string, payer: string): string | null {
  if (ixs.length < 1 || ixs.length > 3) return 'unexpected number of Relay instructions';
  let userSigns = false;
  for (const ix of ixs) {
    if (ix.programId !== RELAY_PROGRAM) return 'Relay asked for an unexpected program';
    for (const k of ix.keys) {
      if (k.pubkey === payer) return 'Relay named the fee payer';
      if (k.isSigner && k.pubkey !== user) return 'Relay asked for another signer';
      if (k.isSigner) userSigns = true;
    }
  }
  return userSigns ? null : 'the person does not sign the Relay deposit';
}

export interface QuoteIn {
  user: string;
  recipient: string;
  chain: string;
  token: string;
  mint: string;
  units: bigint;
  /** Dollars (6 decimals) of the amount to deliver as the token network's own coin, so the token can be sold later. */
  coin?: bigint;
}
/** The coin asked for with a buy, when it is a small share of it; else none. Pure. */
export const coinShare = (coin: bigint, net: bigint): bigint => (coin > 0n && coin <= 5_000_000n && coin * 4n <= net ? coin : 0n);
export interface Deps {
  web3: typeof Web3;
  payer: Web3.Keypair;
  secret: string;
  relayKey?: string;
  feeWallet: string;
  feeBps: number;
  /** Network fee charge in 6-decimal units, from api/_sponsor.ts chargeFor. */
  networkCharge: bigint;
  rpc: <T>(method: string, params: unknown[]) => Promise<T>;
  fetchImpl: typeof fetch;
  now: number;
}

/** Builds the buy. Returns the unsigned transaction, its ticket and what the person receives, or a plain reason it cannot. */
export async function buildCrossBuy(q: QuoteIn, d: Deps): Promise<{ ok: true; tx: string; ticket: string; receive: { amount: string; min: string | null; formatted: string; symbol: string; usd: string | null }; coinUsd: number; seconds: number | null } | { ok: false; status: number; message: string }> {
  const { web3 } = d;
  const destId = DEST_CHAINS[q.chain];
  if (!destId) return { ok: false, status: 400, message: 'That network is not available for one-step buys.' };
  if (q.units < MIN_UNITS) return { ok: false, status: 400, message: 'The smallest buy is $2.' };
  if (q.units > MAX_UNITS) return { ok: false, status: 400, message: 'The largest buy is $10,000.' };
  const split = splitAmount(q.units, d.feeBps, d.networkCharge);
  if (split.net <= 0n) return { ok: false, status: 400, message: 'That amount is too small.' };
  let user: Web3.PublicKey;
  let mint: Web3.PublicKey;
  try {
    user = new web3.PublicKey(q.user);
    mint = new web3.PublicKey(q.mint);
  } catch {
    return { ok: false, status: 400, message: 'bad request' };
  }
  const coin = coinShare(q.coin ?? 0n, split.net);
  const res = await d.fetchImpl(`${RELAY_API}/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(d.relayKey ? { 'x-api-key': d.relayKey } : {}) },
    body: JSON.stringify({ user: q.user, recipient: q.recipient, originChainId: RELAY_SOLANA_ID, destinationChainId: destId, originCurrency: q.mint, destinationCurrency: q.token, amount: split.net.toString(), tradeType: 'EXACT_INPUT', ...(coin > 0n ? { topupGas: true, topupGasAmount: coin.toString() } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  const quote = (await res.json().catch(() => ({}))) as RelayQuote & { message?: string };
  if (!res.ok) return { ok: false, status: 502, message: /too low|AMOUNT_TOO_LOW/i.test(quote.message ?? '') ? 'That amount is too small for this token.' : 'No price for this token right now. Try again in a moment.' };
  const steps = quote.steps ?? [];
  const data = steps.length === 1 ? steps[0]?.items?.[0]?.data : undefined;
  const ixs = data?.instructions ?? [];
  const bad = checkRelayInstructions(ixs, q.user, d.payer.publicKey.toBase58());
  if (bad || !quote.requestId) return { ok: false, status: 502, message: 'No price for this token right now. Try again in a moment.' };
  // Relay's lookup tables, read from the network, so the message stays small.
  const tables: Web3.AddressLookupTableAccount[] = [];
  for (const addr of (data?.addressLookupTableAddresses ?? []).slice(0, 4)) {
    const info = await d.rpc<{ value: { data: [string, string] } | null }>('getAccountInfo', [addr, { encoding: 'base64' }]);
    if (!info.value) continue;
    tables.push(new web3.AddressLookupTableAccount({ key: new web3.PublicKey(addr), state: web3.AddressLookupTableAccount.deserialize(unb64(info.value.data[0])) }));
  }
  const feeWallet = new web3.PublicKey(d.feeWallet);
  const instructions = [
    ...computeBudget(web3),
    transferChecked(web3, ata(web3, user, mint), mint, ata(web3, feeWallet, mint), user, split.fee + split.network),
    ...ixs.map((ix) => new web3.TransactionInstruction({ programId: new web3.PublicKey(ix.programId), keys: ix.keys.map((k) => ({ pubkey: new web3.PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })), data: relayData(ix.data) as unknown as Buffer })),
  ];
  const { blockhash } = (await d.rpc<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
  const message = new web3.TransactionMessage({ payerKey: d.payer.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
  const tx = new web3.VersionedTransaction(message);
  const bytes = message.serialize();
  const ticket = await makeTicket(d.secret, bytes, q.user, quote.requestId, d.now + TICKET_MS);
  const out = quote.details?.currencyOut;
  return {
    ok: true,
    tx: b64(tx.serialize()),
    ticket,
    receive: { amount: out?.amount ?? '0', min: out?.minimumAmount ?? null, formatted: out?.amountFormatted ?? '0', symbol: out?.currency?.symbol ?? '', usd: out?.amountUsd ?? null },
    coinUsd: Number(quote.details?.currencyGasTopup?.amountUsd) || 0,
    seconds: typeof quote.details?.timeEstimate === 'number' ? quote.details.timeEstimate : null,
  };
}

/** Checks a signed buy against its ticket. Returns the person and Relay's request id, or why it is refused. */
export async function checkSignedBuy(web3: typeof Web3, tx: Web3.VersionedTransaction, ticket: string, secret: string, payer: string, now: number): Promise<{ ok: true; user: string; requestId: string } | { ok: false; reason: string }> {
  const t = await readTicket(secret, ticket, now);
  if (!t) return { ok: false, reason: 'the price has expired; get a new one' };
  const bytes = tx.message.serialize();
  if ((await sha(bytes)) !== t.h) return { ok: false, reason: 'the transaction was changed' };
  const keys = tx.message.staticAccountKeys;
  if (tx.message.header.numRequiredSignatures !== 2 || keys[0]?.toBase58() !== payer || keys[1]?.toBase58() !== t.u) return { ok: false, reason: 'unexpected signers' };
  const sig = tx.signatures[1];
  if (!sig || !nacl.sign.detached.verify(bytes, sig, keys[1]!.toBytes())) return { ok: false, reason: 'not signed by the wallet' };
  return { ok: true, user: t.u, requestId: t.r };
}

/** Relay's progress for a request: 'done', 'failed' or 'pending'. */
export async function relayStatus(fetchImpl: typeof fetch, requestId: string, relayKey?: string): Promise<'done' | 'failed' | 'pending'> {
  const res = await fetchImpl(`${RELAY_API}/intents/status?requestId=${encodeURIComponent(requestId)}`, { headers: relayKey ? { 'x-api-key': relayKey } : {}, signal: AbortSignal.timeout(10_000) });
  const s = ((await res.json().catch(() => ({}))) as { status?: string }).status ?? '';
  if (s === 'success') return 'done';
  if (/fail|refund/i.test(s)) return 'failed';
  return 'pending';
}
