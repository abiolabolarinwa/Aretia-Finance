/**
 * Gas-free Solana trades, page side (server: api/_sponsor.ts). When a wallet has almost no SOL and pays with USDC or USDT, the trade is
 * rebuilt so Aretia's fee-payer wallet pays the network fee and any new token account's rent, and one more instruction pays Aretia back
 * in that stablecoin. The user signs it as usual; the server checks it, adds the fee payer's signature and sends it.
 */
import { SWAP_FEE_WALLET } from '../../scripts/walletTools.js';
import type * as Web3 from '@solana/web3.js';
import type { SolRpc } from './raydiumCpmm.js';

export interface SponsorTerms {
  payer: string;
  feeWallet: string;
  mints: string[];
  maxCuPrice: number;
  charge: { baseUnits: string; perAccountUnits: string };
  /** The charge in lamports, for sells for SOL (absent from older servers). */
  lamports?: { base: string; perAccount: string };
}

/** Stands for SOL as the coin a sell pays the fee back in (owner 2026-12-19). */
export const SOL_OUT = 'SOL';

/** Little-endian reads and writes on plain bytes: instruction data is a Uint8Array in the browser, not a Node Buffer. */
const dv = (d: Uint8Array): DataView => new DataView(d.buffer, d.byteOffset, d.byteLength);
export const readU32 = (d: Uint8Array, o: number): number => dv(d).getUint32(o, true);
export const readU64 = (d: Uint8Array, o: number): bigint => dv(d).getBigUint64(o, true);
/** A copy of `d` (or `n` zero bytes) with `v` written as a u64 at `o`. */
export function withU64(d: Uint8Array | number, o: number, v: bigint): Buffer {
  const out = typeof d === 'number' ? new Uint8Array(d) : Uint8Array.from(d);
  dv(out).setBigUint64(o, v, true);
  return out as unknown as Buffer;
}

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
/** Below this much SOL, a stablecoin trade is sponsored. */
export const SPONSOR_BELOW_LAMPORTS = 3_000_000;

let terms: { at: number; value: Promise<SponsorTerms | null> } | null = null;
let known: SponsorTerms | null = null;

/** The server's terms, kept five minutes; null when gas-free trading is off. Never throws. */
export function sponsorTerms(now = Date.now()): Promise<SponsorTerms | null> {
  if (terms && now - terms.at < 300_000) return terms.value;
  const value = fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"op":"terms"}' })
    .then(async (r) => (r.ok ? ((await r.json()) as SponsorTerms) : null))
    .catch(() => null)
    .then((t) => (known = t));
  terms = { at: now, value };
  return value;
}
/** The terms if already read (for the trade box's wording). */
export const knownSponsorTerms = (): SponsorTerms | null => known;

const balances = new Map<string, { at: number; lamports: Promise<number> }>();
/** Sponsored when the server offers it, the trade is paid in USDC/USDT, and the wallet holds almost no SOL. */
export async function shouldSponsor(rpc: SolRpc, user: string, inputMint: string, nativeIn: boolean, now = Date.now(), source: () => Promise<SponsorTerms | null> = () => sponsorTerms(now)): Promise<SponsorTerms | null> {
  if (nativeIn) return null;
  const t = await source();
  if (!t || !(t.mints.includes(inputMint) || (inputMint === SOL_OUT && t.lamports))) return null;
  let b = balances.get(user);
  if (!b || now - b.at > 30_000) {
    b = { at: now, lamports: rpc<{ value: number }>('getBalance', [user, { commitment: 'confirmed' }]).then((r) => r.value).catch(() => Number.MAX_SAFE_INTEGER) };
    balances.set(user, b);
  }
  return (await b.lamports) < SPONSOR_BELOW_LAMPORTS ? t : null;
}

const ata = (web3: typeof Web3, owner: string, mint: string): Web3.PublicKey =>
  web3.PublicKey.findProgramAddressSync([new web3.PublicKey(owner).toBuffer(), new web3.PublicKey(TOKEN_PROGRAM).toBuffer(), new web3.PublicKey(mint).toBuffer()], new web3.PublicKey(ATA_PROGRAM))[0];

/**
 * The same trade with Aretia's fee payer: it pays the fee and funds new token accounts; SOL transfers from the user (a Jito tip) are
 * left out (the user has no SOL); the priority price is held to the server's cap; and the stablecoin charge is added. Returns the new
 * transaction and the charge in the input token's units. The transaction must not use lookup tables (Aretia's builder does not).
 */
export function sponsorTransaction(web3: typeof Web3, tx: Web3.VersionedTransaction, t: SponsorTerms, user: string, mint: string): { transaction: Web3.VersionedTransaction; charge: bigint } {
  const msg = web3.TransactionMessage.decompile(tx.message);
  const payer = new web3.PublicKey(t.payer);
  let creates = 0;
  const out: Web3.TransactionInstruction[] = [];
  for (const ix of msg.instructions) {
    const program = ix.programId.toBase58();
    // A SOL transfer from the wallet (a tip) cannot be paid by a wallet with no SOL, so it is left out; the Aretia fee on a sale for SOL,
    // paid from the SOL the sale gave, to Aretia's fee wallet, stays.
    if (program === SYSTEM_PROGRAM && ix.data.length >= 4 && readU32(ix.data, 0) === 2 && ix.keys[1]?.pubkey.toBase58() !== t.feeWallet && ix.keys[1]?.pubkey.toBase58() !== SWAP_FEE_WALLET) continue;
    if (program === ATA_PROGRAM) {
      creates += 1;
      out.push(new web3.TransactionInstruction({ programId: ix.programId, data: ix.data, keys: ix.keys.map((k, i) => (i === 0 ? { pubkey: payer, isSigner: true, isWritable: true } : k)) }));
      continue;
    }
    if (program === COMPUTE_BUDGET && ix.data[0] === 3 && ix.data.length >= 9) {
      const price = readU64(ix.data, 1);
      if (price > BigInt(t.maxCuPrice)) {
        const data = withU64(ix.data, 1, BigInt(t.maxCuPrice));
        out.push(new web3.TransactionInstruction({ programId: ix.programId, data, keys: ix.keys }));
        continue;
      }
    }
    out.push(ix);
  }
  if (mint === SOL_OUT) {
    // Paid back in SOL, at the end, from what the sell gave.
    const lamports = BigInt(t.lamports!.base) + BigInt(t.lamports!.perAccount) * BigInt(creates);
    out.push(solChargeInstruction(web3, user, t.feeWallet, lamports));
    const message = new web3.TransactionMessage({ payerKey: payer, recentBlockhash: msg.recentBlockhash, instructions: out }).compileToV0Message();
    return { transaction: new web3.VersionedTransaction(message), charge: lamports };
  }
  const charge = BigInt(t.charge.baseUnits) + BigInt(t.charge.perAccountUnits) * BigInt(creates);
  const data = withU64(9, 1, charge);
  data[0] = 3; // SPL Token transfer
  out.push(
    new web3.TransactionInstruction({
      programId: new web3.PublicKey(TOKEN_PROGRAM),
      keys: [
        { pubkey: ata(web3, user, mint), isSigner: false, isWritable: true },
        { pubkey: ata(web3, t.feeWallet, mint), isSigner: false, isWritable: true },
        { pubkey: new web3.PublicKey(user), isSigner: true, isWritable: false },
      ],
      data,
    }),
  );
  const message = new web3.TransactionMessage({ payerKey: payer, recentBlockhash: msg.recentBlockhash, instructions: out }).compileToV0Message();
  return { transaction: new web3.VersionedTransaction(message), charge };
}

/** A System Program transfer of `lamports` from the user to Aretia's fee wallet. */
export function solChargeInstruction(web3: typeof Web3, user: string, feeWallet: string, lamports: bigint): Web3.TransactionInstruction {
  const data = withU64(12, 4, lamports);
  data[0] = 2; // System Program transfer (u32 2, little-endian)
  return new web3.TransactionInstruction({
    programId: new web3.PublicKey(SYSTEM_PROGRAM),
    keys: [
      { pubkey: new web3.PublicKey(user), isSigner: true, isWritable: true },
      { pubkey: new web3.PublicKey(feeWallet), isSigner: false, isWritable: true },
    ],
    data,
  });
}

/** Is this transaction paid by someone other than the user (so it goes to Aretia's server, which adds the fee payer's signature)? */
export const isSponsored = (tx: Web3.VersionedTransaction, user: string): boolean => tx.message.staticAccountKeys[0]?.toBase58() !== user;

/** Sends a user-signed sponsored transaction through Aretia's server. Returns the signature. */
export async function sendSponsored(serialized: Uint8Array): Promise<string> {
  let bin = '';
  for (const b of serialized) bin += String.fromCharCode(b);
  const res = await fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'send', tx: btoa(bin) }) });
  const b = (await res.json().catch(() => null)) as { signature?: string; message?: string } | null;
  if (!res.ok || !b?.signature) throw new Error(b?.message ?? 'The trade could not be sent. Nothing was sent.');
  return b.signature;
}
