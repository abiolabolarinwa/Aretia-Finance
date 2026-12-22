/**
 * The exact transactions GiftCard asks a wallet to sign, built here and nowhere else (tested in txs.test.ts against the contract's
 * ABI and the program's instruction layout). Nothing is sent from this file.
 */
import { keccak256 } from '../swings/core/keccak.js';
import { FEE_WALLET_SOL } from './networks.js';

const enc = new TextEncoder();
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const sel = (sig: string): string => hex(keccak256(enc.encode(sig)).slice(0, 4));
const word = (v: bigint | string): string => {
  if (typeof v === 'string') return v.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  if (v < 0n) throw new Error('negative');
  return v.toString(16).padStart(64, '0');
};

export const EVM_SELECTORS = {
  approve: sel('approve(address,uint256)'),
  allowance: sel('allowance(address,address)'),
  balanceOf: sel('balanceOf(address)'),
  create: sel('createGiftCard(address,uint256,uint64,bytes32)'),
  accept: sel('acceptGiftCard(uint256)'),
  decline: sel('declineGiftCard(uint256)'),
  cancel: sel('cancelGiftCard(uint256)'),
  refund: sel('refundExpiredGift(uint256)'),
};

export interface EvmTx {
  from: string;
  to: string;
  data: string;
  value: '0x0';
  chainId: string;
}
const tx = (from: string, to: string, data: string, chainId: number): EvmTx => ({ from, to, data: '0x' + data, value: '0x0', chainId: '0x' + chainId.toString(16) });

/** Approves exactly the gift amount (never an unlimited allowance). */
export function evmApprove(from: string, usdc: string, contract: string, amount: bigint, chainId: number): EvmTx {
  return tx(from, usdc, EVM_SELECTORS.approve + word(contract) + word(amount), chainId);
}
export function evmCreate(from: string, contract: string, recipient: string, amount: bigint, expiry: number, ref: string, chainId: number): EvmTx {
  if (!/^0x[0-9a-fA-F]{64}$/.test(ref)) throw new Error('bad ref');
  return tx(from, contract, EVM_SELECTORS.create + word(recipient) + word(amount) + word(BigInt(expiry)) + word(ref), chainId);
}
/** A plain USDC transfer (on Arc: a little USDC so the recipient can pay the network fee to accept). */
export function evmTransfer(from: string, usdc: string, to: string, amount: bigint, chainId: number): EvmTx {
  return tx(from, usdc, 'a9059cbb' + word(to) + word(amount), chainId);
}
export type GiftAction = 'accept' | 'decline' | 'cancel' | 'refund';
export function evmAction(action: GiftAction, from: string, contract: string, id: bigint, chainId: number): EvmTx {
  return tx(from, contract, EVM_SELECTORS[action] + word(id), chainId);
}
export const evmBalanceCall = (usdc: string, owner: string): { to: string; data: string } => ({ to: usdc, data: '0x' + EVM_SELECTORS.balanceOf + word(owner) });
export const evmAllowanceCall = (usdc: string, owner: string, spender: string): { to: string; data: string } => ({ to: usdc, data: '0x' + EVM_SELECTORS.allowance + word(owner) + word(spender) });

// ---- Solana ----------------------------------------------------------------------------------------------------------------------
export const SPL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM = '11111111111111111111111111111111';

/** Anchor's instruction discriminator: sha256("global:<name>")[0..8]. */
export async function anchorDisc(name: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`global:${name}`))).slice(0, 8);
}
const u64le = (v: bigint): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};
const i64le = (v: bigint): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, v, true);
  return b;
};
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
export const fromHex = (h: string): Uint8Array => Uint8Array.from(h.replace(/^0x/, '').match(/../g)!.map((x) => parseInt(x, 16)));

export async function solCreateData(id: bigint, amount: bigint, expiry: number, ref: string): Promise<Uint8Array> {
  return concat(await anchorDisc('create_gift'), u64le(id), u64le(amount), i64le(BigInt(expiry)), fromHex(ref));
}
export async function solActionData(action: GiftAction): Promise<Uint8Array> {
  return anchorDisc({ accept: 'accept_gift', decline: 'decline_gift', cancel: 'cancel_gift', refund: 'refund_expired_gift' }[action]);
}

/** Account lists, in the program's order (program/aretia-giftcard/.../lib.rs). [address, writable, signer]. */
export type Meta = [string, boolean, boolean];
export interface SolAddresses {
  gift: string;
  vault: string;
  senderToken: string;
  recipientToken: string;
  /** The fee wallet's USDC account (made on accept if missing). */
  feeToken: string;
}
export function solCreateAccounts(sender: string, recipient: string, mint: string, a: SolAddresses): Meta[] {
  return [[sender, true, true], [recipient, false, false], [mint, false, false], [a.senderToken, true, false], [a.gift, true, false], [a.vault, true, false], [SPL_TOKEN, false, false], [SYSTEM, false, false]];
}
export function solActionAccounts(action: GiftAction, signer: string, sender: string, mint: string, a: SolAddresses): Meta[] {
  if (action === 'decline') return [[signer, false, true], [a.gift, true, false]];
  if (action === 'accept') return [[signer, true, true], [sender, true, false], [a.gift, true, false], [a.vault, true, false], [mint, false, false], [a.recipientToken, true, false], [FEE_WALLET_SOL, false, false], [a.feeToken, true, false], [SPL_TOKEN, false, false], [ATA_PROGRAM, false, false], [SYSTEM, false, false]];
  return [[signer, false, true], [sender, true, false], [a.gift, true, false], [a.vault, true, false], [mint, false, false], [a.senderToken, true, false], [SPL_TOKEN, false, false]];
}
