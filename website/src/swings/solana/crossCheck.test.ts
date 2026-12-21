import * as web3 from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { SWAP_FEE_WALLET } from '../../scripts/walletTools';
import { crossBuyProblem, DEPOSIT_TOKEN, RELAY_DEPOSIT_PROGRAM } from './crossCheck';

const T = new web3.PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const A = new web3.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const mint = new web3.PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const user = web3.Keypair.generate().publicKey;
const payer = web3.Keypair.generate().publicKey;
const thief = web3.Keypair.generate().publicKey;
const ata = (o: web3.PublicKey): web3.PublicKey => web3.PublicKey.findProgramAddressSync([o.toBytes(), T.toBytes(), mint.toBytes()], A)[0];
const num = (n: bigint): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const fee = (n: bigint, to = new web3.PublicKey(SWAP_FEE_WALLET)): web3.TransactionInstruction => new web3.TransactionInstruction({ programId: T, data: Buffer.concat([Buffer.from([12]), num(n), Buffer.from([6])]), keys: [ata(user), mint, ata(to), user].map((pubkey, i) => ({ pubkey, isSigner: i === 3, isWritable: i !== 1 })) });
const deposit = (n: bigint): web3.TransactionInstruction => new web3.TransactionInstruction({ programId: new web3.PublicKey(RELAY_DEPOSIT_PROGRAM), data: Buffer.concat([Buffer.from(DEPOSIT_TOKEN), num(n), Buffer.alloc(32)]), keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: ata(user), isSigner: false, isWritable: true }] });
const build = (ixs: web3.TransactionInstruction[], p = payer): web3.VersionedTransaction => new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: p, recentBlockhash: mint.toBase58(), instructions: ixs }).compileToV0Message());
const want = { user: user.toBase58(), mint: mint.toBase58(), units: 10_000_000n };
const why = (tx: web3.VersionedTransaction): string | null => crossBuyProblem(web3, tx, want);

describe('crossBuyProblem', () => {
  it('accepts the fee and the deposit for the amount typed', () => expect(why(build([fee(100_000n), deposit(9_900_000n)]))).toBeNull());
  it('refuses more than was typed, a large fee, or a fee to someone else', () => {
    expect(why(build([fee(100_000n), deposit(9_900_001n)]))).toMatch(/more than you entered/);
    expect(why(build([fee(5_000_000n), deposit(5_000_000n)]))).toMatch(/too high/);
    expect(why(build([fee(100_000n, thief), deposit(9_900_000n)]))).toMatch(/somewhere else/);
  });
  it('refuses any other call, a second payment, and paying the network fee', () => {
    expect(why(build([deposit(1n), web3.SystemProgram.transfer({ fromPubkey: user, toPubkey: thief, lamports: 1 })]))).toMatch(/does not use/);
    expect(why(build([fee(1n), fee(1n), deposit(1n)]))).toMatch(/does not/);
    expect(why(build([deposit(1n), deposit(1n)]))).toMatch(/deposit/);
    expect(why(build([deposit(1n)], user))).toMatch(/yours to pay/);
    expect(why(build([fee(1n)]))).toMatch(/buys nothing/);
  });
});
