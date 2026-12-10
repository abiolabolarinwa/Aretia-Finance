import { describe, expect, it } from 'vitest';
import * as web3 from '@solana/web3.js';
import nacl from 'tweetnacl';
import { checkSponsored, FEE_WALLET, STABLE_MINTS } from './_sponsor';
import { sponsorTransaction } from '../src/swings/solana/sponsor';

const ATA = new web3.PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xT1Y1VdmB2L6sdgSH');
const payer = web3.Keypair.generate();
const user = web3.Keypair.generate();
const USDC = STABLE_MINTS[0]!;
const terms = { payer: payer.publicKey.toBase58(), feeWallet: FEE_WALLET, mints: STABLE_MINTS, maxCuPrice: 500_000, charge: { baseUnits: '20000', perAccountUnits: '150000' } };
const USD = 60;

function userTx(): web3.VersionedTransaction {
  const ixs = [
    web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
    web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000_000 }),
    new web3.TransactionInstruction({
      programId: ATA,
      data: Buffer.from([1]),
      keys: [
        { pubkey: user.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3.Keypair.generate().publicKey, isSigner: false, isWritable: true },
        { pubkey: user.publicKey, isSigner: false, isWritable: false },
      ],
    }),
    web3.SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: web3.Keypair.generate().publicKey, lamports: 1000 }),
  ];
  const m = new web3.TransactionMessage({ payerKey: user.publicKey, recentBlockhash: web3.Keypair.generate().publicKey.toBase58(), instructions: ixs }).compileToV0Message();
  return new web3.VersionedTransaction(m);
}
const signUser = (tx: web3.VersionedTransaction): web3.VersionedTransaction => {
  tx.signatures[1] = nacl.sign.detached(tx.message.serialize(), user.secretKey);
  return tx;
};
const sponsored = (t = terms) => sponsorTransaction(web3, userTx(), t, user.publicKey.toBase58(), USDC);

describe('gas-free Solana trades', () => {
  it('page rewrite: payer funds the account, tip dropped, price capped, charge added; the server accepts it', () => {
    const { transaction, charge } = sponsored();
    expect(charge).toBe(170_000n);
    expect(transaction.message.staticAccountKeys[0]!.toBase58()).toBe(payer.publicKey.toBase58());
    expect(checkSponsored(web3, signUser(transaction), payer.publicKey.toBase58(), USD)).toMatchObject({ ok: true, user: user.publicKey.toBase58(), paidUnits: 170_000n, paidMint: USDC });
  });
  it('refuses a transaction the user has not signed', () => {
    expect(checkSponsored(web3, sponsored().transaction, payer.publicKey.toBase58(), USD).ok).toBe(false);
  });
  it('refuses any other use of the fee payer (draining it)', () => {
    const msg = web3.TransactionMessage.decompile(sponsored().transaction.message);
    msg.instructions.push(web3.SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: user.publicKey, lamports: 1_000_000_000 }));
    const evil = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: msg.recentBlockhash, instructions: msg.instructions }).compileToV0Message());
    expect(checkSponsored(web3, signUser(evil), payer.publicKey.toBase58(), USD)).toMatchObject({ ok: false, reason: 'the fee payer is used by an instruction' });
  });
  it('refuses when the fee is not paid back', () => {
    const { transaction } = sponsored({ ...terms, charge: { baseUnits: '1', perAccountUnits: '0' } });
    expect(checkSponsored(web3, signUser(transaction), payer.publicKey.toBase58(), USD).ok).toBe(false);
  });
  it('refuses a charge paid to someone other than Aretia', () => {
    const { transaction } = sponsored({ ...terms, feeWallet: web3.Keypair.generate().publicKey.toBase58() });
    expect(checkSponsored(web3, signUser(transaction), payer.publicKey.toBase58(), USD).ok).toBe(false);
  });
});
