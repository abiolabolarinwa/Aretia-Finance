import * as web3 from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CCTP } from './cctp';
import { burnData, burnInstruction, DEPOSIT_FOR_BURN_WITH_HOOK_TAG, evm32, solanaMaxFee, STANDARD_FINALITY, TOKEN_MESSENGER_MINTER_V2 } from './cctpSolana';

const ME = '0x1111111111111111111111111111111111111111';

describe('CCTP from Solana into perps', () => {
  it('uses Anchor’s tag for deposit_for_burn_with_hook', () => {
    expect(Buffer.from(DEPOSIT_FOR_BURN_WITH_HOOK_TAG).toString('hex')).toBe(createHash('sha256').update('global:deposit_for_burn_with_hook').digest('hex').slice(0, 16));
  });
  it('lays out the parameters: amount, domain 19, forwarder twice, fee, finality, hook naming the perps account', () => {
    const d = Buffer.from(burnData(ME, 10_000_000n, 250_000n));
    expect(d.readBigUInt64LE(8)).toBe(10_000_000n);
    expect(d.readUInt32LE(16)).toBe(19);
    const fwd = Buffer.from(evm32(CCTP.mainnet.forwarder));
    expect(d.subarray(20, 52).equals(fwd)).toBe(true);
    expect(d.subarray(52, 84).equals(fwd)).toBe(true);
    expect(d.readBigUInt64LE(84)).toBe(250_000n);
    expect(d.readUInt32LE(92)).toBe(STANDARD_FINALITY);
    expect(d.readUInt32LE(96)).toBe(56);
    expect(d.subarray(100).toString('hex')).toContain(ME.slice(2));
    expect(d.length).toBe(156);
  });
  it('refuses a fee at or above the amount, and a bad recipient', () => {
    expect(() => burnData(ME, 100n, 100n)).toThrow();
    expect(() => burnData('0x12', 10_000_000n, 1n)).toThrow();
  });
  it('builds the instruction with the person as owner and payer and the record as a signer', () => {
    const owner = web3.Keypair.generate().publicKey;
    const event = web3.Keypair.generate().publicKey;
    const ix = burnInstruction(web3, owner, event, ME, 10_000_000n, 250_000n);
    expect(ix.programId.toBase58()).toBe(TOKEN_MESSENGER_MINTER_V2);
    expect(ix.keys).toHaveLength(18);
    expect(ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58())).toEqual([owner.toBase58(), owner.toBase58(), event.toBase58()]);
  });
  it('reads Circle’s fee quote at standard finality', () => {
    const rows = [
      { finalityThreshold: 1000, minimumFee: 1, forwardFee: { low: 225171, med: 236153, high: 247134 } },
      { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 225171, med: 236153, high: 247134 } },
    ];
    expect(solanaMaxFee(rows, 10_000_000n)).toBe(247_134n);
    expect(solanaMaxFee(null, 1n)).toBeNull();
  });
});
