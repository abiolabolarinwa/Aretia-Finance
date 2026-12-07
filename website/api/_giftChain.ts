/**
 * Reads Aretia GiftCard state back from the chains, at a confirmed depth, so the server never takes the page's word for money.
 *
 *  - EVM: `getGiftCard(id)` is called at (latest block - confirmations), so a gift is shown funded or accepted only once that block is
 *    deep enough not to be reorganised away. A create transaction is matched to its row by the `ref` the contract stored and emitted.
 *  - Solana: the gift record account is read with the "finalized" commitment and must be owned by the GiftCard program.
 *
 * Every RPC failure is an error ("try again"), never a status. Nothing here signs or sends anything.
 */
import { keccak256 } from '../src/swings/core/keccak.js';
import type { GiftNetwork } from '../src/giftcard/networks.js';

export type ChainStatus = 'pending' | 'redeemed' | 'declined' | 'cancelled' | 'refunded';
export interface ChainGift {
  sender: string;
  recipient: string;
  amount: bigint;
  expiry: number;
  status: ChainStatus;
  ref: string;
  /** Solana only: the record's own id. */
  id?: bigint;
}
export type Fetch = typeof fetch;

export class ChainUnavailable extends Error {}

const enc = new TextEncoder();
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const selector = (sig: string): string => hex(keccak256(enc.encode(sig)).slice(0, 4));
export const topic = (sig: string): string => '0x' + hex(keccak256(enc.encode(sig)));
export const GIFT_CREATED = topic('GiftCreated(uint256,address,address,uint256,uint64,bytes32)');
const GET_GIFT = selector('getGiftCard(uint256)');
const EVM_STATUS: Record<number, ChainStatus | undefined> = { 1: 'pending', 2: 'redeemed', 3: 'declined', 4: 'cancelled', 5: 'refunded' };

async function rpc(net: GiftNetwork, urls: string[], method: string, params: unknown[], fetchImpl: Fetch): Promise<unknown> {
  let last = '';
  for (const url of urls) {
    try {
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      if (!r.ok) {
        last = `${r.status}`;
        continue;
      }
      const body = (await r.json()) as { result?: unknown; error?: { message?: string } };
      if (body.error) {
        last = body.error.message ?? 'error';
        continue;
      }
      return body.result;
    } catch (e) {
      last = String(e);
    }
  }
  throw new ChainUnavailable(`${net.name} could not be reached (${last}).`);
}

const word = (data: string, i: number): string => data.slice(2 + i * 64, 2 + (i + 1) * 64);
const addrOf = (w: string): string => '0x' + w.slice(24);

/** The block that is deep enough to trust on this network. */
async function safeBlock(net: GiftNetwork, urls: string[], fetchImpl: Fetch): Promise<bigint> {
  const latest = BigInt(String(await rpc(net, urls, 'eth_blockNumber', [], fetchImpl)));
  return latest - BigInt(net.confirmations);
}

/** The gift as stored by the contract at a confirmed block, or null when no such gift exists (yet, at that depth). */
export async function readEvmGift(net: GiftNetwork, urls: string[], contract: string, id: bigint, fetchImpl: Fetch, now: number): Promise<ChainGift | null> {
  const safe = await safeBlock(net, urls, fetchImpl);
  const data = '0x' + GET_GIFT + id.toString(16).padStart(64, '0');
  const out = String(await rpc(net, urls, 'eth_call', [{ to: contract, data }, '0x' + safe.toString(16)], fetchImpl));
  if (!/^0x[0-9a-f]*$/i.test(out) || out.length < 2 + 6 * 64) throw new ChainUnavailable(`${net.name} gave an unreadable answer.`);
  const status = EVM_STATUS[Number(BigInt('0x' + word(out, 3)))];
  if (!status) return null;
  void now;
  return {
    sender: addrOf(word(out, 0)).toLowerCase(),
    expiry: Number(BigInt('0x' + word(out, 1))),
    recipient: addrOf(word(out, 2)).toLowerCase(),
    status,
    amount: BigInt('0x' + word(out, 4)),
    ref: '0x' + word(out, 5).toLowerCase(),
  };
}

export type CreatedLookup = { kind: 'found'; id: bigint } | { kind: 'not-final' } | { kind: 'failed' } | { kind: 'not-found' };

/** Which gift id a create transaction made, matched by `ref`, once the transaction is at a confirmed depth. */
export async function findEvmCreated(net: GiftNetwork, urls: string[], contract: string, tx: string, ref: string, fetchImpl: Fetch): Promise<CreatedLookup> {
  const receipt = (await rpc(net, urls, 'eth_getTransactionReceipt', [tx], fetchImpl)) as { status?: string; blockNumber?: string; logs?: { address: string; topics: string[]; data: string }[] } | null;
  if (!receipt || !receipt.blockNumber) return { kind: 'not-final' };
  if (BigInt(receipt.blockNumber) > (await safeBlock(net, urls, fetchImpl))) return { kind: 'not-final' };
  if (receipt.status !== '0x1') return { kind: 'failed' };
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== contract.toLowerCase() || log.topics[0]?.toLowerCase() !== GIFT_CREATED) continue;
    if ('0x' + word(log.data, 2).toLowerCase() === ref.toLowerCase() && log.topics[1]) return { kind: 'found', id: BigInt(log.topics[1]) };
  }
  return { kind: 'not-found' };
}

// ---- Solana ----------------------------------------------------------------------------------------------------------------------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function toBase58(bytes: Uint8Array): string {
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
}

/** Anchor's account discriminator for `Gift`: the first 8 bytes of sha256("account:Gift"). */
export async function giftDiscriminator(): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('account:Gift'))).slice(0, 8);
}
const SOL_STATUS: (ChainStatus | undefined)[] = ['pending', 'redeemed', 'declined', 'cancelled', 'refunded'];

/** Parses a Gift record's bytes (layout in program/aretia-giftcard/programs/aretia-giftcard/src/lib.rs). */
export async function parseSolanaGift(data: Uint8Array): Promise<ChainGift | null> {
  if (data.length < 8 + 32 + 32 + 8 * 4 + 1 + 8 + 32) return null;
  const disc = await giftDiscriminator();
  if (!disc.every((b, i) => data[i] === b)) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8;
  const sender = toBase58(data.slice(o, o + 32));
  o += 32;
  const recipient = toBase58(data.slice(o, o + 32));
  o += 32;
  const id = v.getBigUint64(o, true);
  o += 8;
  const amount = v.getBigUint64(o, true);
  o += 16; // amount, created_at
  const expiry = Number(v.getBigInt64(o, true));
  o += 8;
  const status = SOL_STATUS[data[o]!];
  o += 1 + 8; // status, ended_at
  const ref = '0x' + hex(data.slice(o, o + 32));
  return status ? { sender, recipient, id, amount, expiry, status, ref } : null;
}

/** The finalized gift record at `address`, or null when it does not exist (yet) or is not the GiftCard program's. */
export async function readSolanaGift(net: GiftNetwork, urls: string[], program: string, address: string, fetchImpl: Fetch): Promise<ChainGift | null> {
  const r = (await rpc(net, urls, 'getAccountInfo', [address, { encoding: 'base64', commitment: 'finalized' }], fetchImpl)) as { value?: { owner?: string; data?: [string, string] } | null } | null;
  const acc = r?.value;
  if (!acc || acc.owner !== program || !Array.isArray(acc.data)) return null;
  const bytes = Uint8Array.from(atob(acc.data[0]), (c) => c.charCodeAt(0));
  return parseSolanaGift(bytes);
}
