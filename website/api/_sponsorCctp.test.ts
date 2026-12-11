import * as web3 from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { burnInstruction } from '../src/swings/perps/cctpSolana';
import { checkSponsoredCctp, reclaimInstruction, RECLAIM_TAG } from './_sponsorCctp';
import { createHash } from 'node:crypto';

const ME = '0x1111111111111111111111111111111111111111';
const payer = web3.Keypair.generate();
const user = web3.Keypair.generate();
const BLOCKHASH = web3.Keypair.generate().publicKey.toBase58();

function build(ixs?: (event: web3.PublicKey) => web3.TransactionInstruction[], sign = true) {
  const event = web3.Keypair.generate();
  const list = ixs ? ixs(event.publicKey) : [burnInstruction(web3, user.publicKey, event.publicKey, ME, 10_000_000n, 250_000n, payer.publicKey)];
  const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BLOCKHASH, instructions: list }).compileToV0Message());
  if (sign) tx.sign([user, event]);
  return { tx, event };
}

describe('gas-free perps deposits from Solana', () => {
  it('accepts Circle’s deposit with Aretia paying fee and rent', () => {
    const { tx, event } = build();
    const c = checkSponsoredCctp(web3, tx, payer.publicKey.toBase58());
    expect(c).toMatchObject({ ok: true, user: user.publicKey.toBase58(), event: event.publicKey.toBase58() });
  });
  it('refuses without the person’s signature', () => {
    const { tx } = build(undefined, false);
    expect(checkSponsoredCctp(web3, tx, payer.publicKey.toBase58()).ok).toBe(false);
  });
  it('refuses any other instruction, such as a SOL transfer from the payer', () => {
    const { tx } = build((ev) => [
      burnInstruction(web3, user.publicKey, ev, ME, 10_000_000n, 250_000n, payer.publicKey),
      web3.SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: user.publicKey, lamports: 1 }),
    ]);
    expect(checkSponsoredCctp(web3, tx, payer.publicKey.toBase58()).ok).toBe(false);
  });
  it('refuses a deposit the person pays the rent for themselves (not what is sponsored)', () => {
    const { tx } = build((ev) => [burnInstruction(web3, user.publicKey, ev, ME, 10_000_000n, 250_000n, user.publicKey)]);
    expect(checkSponsoredCctp(web3, tx, payer.publicKey.toBase58()).ok).toBe(false);
  });
  it('refuses a fee as large as the amount', () => {
    const { tx } = build((ev) => {
      const ix = burnInstruction(web3, user.publicKey, ev, ME, 10_000_000n, 250_000n, payer.publicKey);
      const d = Buffer.from(ix.data);
      d.writeBigUInt64LE(5_000_000n, 84);
      return [new web3.TransactionInstruction({ programId: ix.programId, keys: ix.keys, data: d })];
    });
    expect(checkSponsoredCctp(web3, tx, payer.publicKey.toBase58())).toMatchObject({ ok: false });
  });
  it('builds Circle’s reclaim with Anchor’s tag', () => {
    expect(RECLAIM_TAG).toBe(createHash('sha256').update('global:reclaim_event_account').digest('hex').slice(0, 16));
    const ix = reclaimInstruction(web3, payer.publicKey, user.publicKey, '0x' + 'ab'.repeat(130), '0x' + 'cd'.repeat(300));
    expect(ix.keys[0]).toMatchObject({ isSigner: true, isWritable: true });
    expect(ix.data.length).toBe(8 + 4 + 130 + 4 + 300);
  });
});
