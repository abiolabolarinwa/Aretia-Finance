/**
 * Checks a one-step cross-network buy built by Aretia's server, in the page, before the wallet signs it. The page works out for itself what the
 * transaction can take: it may only pay Aretia's fee and Relay's deposit, in the coin chosen, for no more than the amount typed.
 * So even a wrong answer from the server cannot take more than the person agreed to.
 */
import type * as Web3 from '@solana/web3.js';
import { SWAP_FEE_WALLET } from '../../scripts/walletTools.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
/** Relay's deposit program on Solana and its deposit_token call (checked against a live quote 2026-12-21: amount as u64 at byte 8). */
export const RELAY_DEPOSIT_PROGRAM = '99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2';
export const DEPOSIT_TOKEN = [0x0b, 0x9c, 0x60, 0xda, 0x27, 0xa3, 0xb4, 0x13];

const u64 = (d: Uint8Array, o: number): bigint => new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(o, true);

/** Why this transaction must not be signed, or null when it is what was agreed. */
export function crossBuyProblem(web3: typeof Web3, tx: Web3.VersionedTransaction, want: { user: string; mint: string; units: bigint }): string | null {
  const msg = tx.message;
  const keys = msg.staticAccountKeys.map((k) => k.toBase58());
  if (keys[0] === want.user) return 'the network fee would be yours to pay';
  if (msg.header.numRequiredSignatures !== 2 || keys[1] !== want.user) return 'it asks for other signatures';
  const ata = (owner: string): string =>
    web3.PublicKey.findProgramAddressSync([new web3.PublicKey(owner).toBytes(), new web3.PublicKey(TOKEN_PROGRAM).toBytes(), new web3.PublicKey(want.mint).toBytes()], new web3.PublicKey(ATA_PROGRAM))[0].toBase58();
  const mine = ata(want.user);
  let total = 0n;
  let fees = 0;
  let deposits = 0;
  for (const ix of msg.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    const acc = ix.accountKeyIndexes.map((i) => keys[i]);
    if (program === COMPUTE_BUDGET) continue;
    if (program === TOKEN_PROGRAM) {
      if (ix.data[0] !== 12 || ix.data.length !== 10 || ++fees > 1) return 'it moves tokens in a way Aretia does not';
      if (acc[0] !== mine || acc[2] !== ata(SWAP_FEE_WALLET) || acc[3] !== want.user) return 'its fee goes somewhere else';
      const fee = u64(ix.data, 1);
      // 0.58% and a small fixed network charge; never more than 1% plus $1.
      if (fee > want.units / 100n + 1_000_000n) return 'its fee is too high';
      total += fee;
      continue;
    }
    if (program === RELAY_DEPOSIT_PROGRAM) {
      if (++deposits > 1 || ix.data.length < 16 || DEPOSIT_TOKEN.some((b, i) => ix.data[i] !== b)) return 'its deposit is not one Aretia knows';
      total += u64(ix.data, 8);
      continue;
    }
    return 'it calls a program Aretia does not use here';
  }
  if (deposits !== 1) return 'it buys nothing';
  return total > want.units ? 'it would take more than you entered' : null;
}
