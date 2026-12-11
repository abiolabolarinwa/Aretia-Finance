/**
 * Gas-free perps deposits from Solana (owner, 2026-12-11): Aretia's fee payer (api/_sponsor.ts) pays the network fee and the rent of
 * the record Circle's program keeps for a deposit (src/swings/perps/cctpSolana.ts), and charges nothing. The rent comes back: after 5
 * days Circle's program lets the payer close the record (reclaim_event_account), which the daily job here does.
 *
 * THE FEE PAYER IS A HOT WALLET. checkSponsoredCctp signs nothing unless:
 *  - no lookup tables; exactly three signers: the payer, the person, a fresh record key; the person's and the record's signatures verify;
 *  - apart from optional compute-budget limits (capped), the only instruction is Circle's deposit_for_burn_with_hook, burning USDC owned
 *    by the person, to HyperCore (domain 19) with mint recipient and destination caller both Circle's CctpForwarder and a forward hook
 *    for the perps balance;
 *  - the payer appears only as fee payer and as that instruction's rent payer.
 * The network's own simulation, a per-wallet daily count and the daily spending cap (api/_sponsor.ts) still apply.
 */
import type * as Web3 from '@solana/web3.js';
import nacl from 'tweetnacl';

export const TMM_V2 = 'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe';
export const MT_V2 = 'CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC';
export const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** Circle's CctpForwarder on HyperEVM, the same as src/swings/perps/cctp.ts (mainnet). */
export const FORWARDER = 'b21d281dedb17ae5b501f6aa8256fe38c4e45757';
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
const BURN_TAG = '6ff53e83cc6cdf9b';
/** sha256("global:reclaim_event_account")[0..8]. */
export const RECLAIM_TAG = '5ec6b49f83ec0fae';
/** Upper bound of the record's rent, for the daily cap (it is reclaimed after 5 days). */
export const RECORD_RENT_LAMPORTS = 5_000_000;
export const RECLAIM_AFTER_MS = 5 * 86_400_000 + 10 * 60_000;
const MAX_CU_PRICE = 500_000;
const MAX_CU_LIMIT = 400_000;

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export interface CctpChecked {
  ok: boolean;
  reason?: string;
  user?: string;
  event?: string;
  costLamports?: number;
}

export function checkSponsoredCctp(web3: typeof Web3, tx: Web3.VersionedTransaction, payer: string): CctpChecked {
  const m = tx.message;
  const no = (reason: string): CctpChecked => ({ ok: false, reason });
  if ('addressTableLookups' in m && m.addressTableLookups.length > 0) return no('lookup tables are not allowed');
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  if (m.header.numRequiredSignatures !== 3 || keys[0] !== payer) return no('the fee payer must be first of exactly three signers');
  // The person's and the record's signatures (signers 1 and 2, in whichever order the message lists them) must both verify.
  const bytes = m.serialize();
  for (const i of [1, 2]) {
    const sig = tx.signatures[i];
    if (!sig || !nacl.sign.detached.verify(bytes, sig, m.staticAccountKeys[i]!.toBytes())) return no('the transaction is not signed by the person and the record key');
  }
  let user: string | undefined;
  let event: string | undefined;
  let burns = 0;
  let cuPrice = 0;
  let cuLimit = 200_000;
  for (const ix of m.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    const acc = ix.accountKeyIndexes;
    const data = ix.data;
    if (program === COMPUTE_BUDGET) {
      if (acc.length) return no('unexpected compute budget accounts');
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (data[0] === 2 && data.length >= 5) cuLimit = view.getUint32(1, true);
      else if (data[0] === 3 && data.length >= 9) cuPrice = Number(view.getBigUint64(1, true));
      else return no('unexpected compute budget instruction');
      continue;
    }
    if (program !== TMM_V2) return no('only Circle’s deposit may be paid for');
    burns += 1;
    if (hex(data.subarray(0, 8)) !== BURN_TAG) return no('not a Circle deposit');
    // DepositForBurnContext: owner, event_rent_payer, ..., burn_token_mint (10), message_sent_event_data (11).
    const ownerAt = acc[0]!;
    const eventAt = acc[11]!;
    if (acc.length !== 18 || acc[1] !== 0 || ownerAt === eventAt || ![1, 2].includes(ownerAt) || ![1, 2].includes(eventAt) || keys[acc[10]!] !== SOLANA_USDC) return no('the deposit accounts are not as expected');
    user = keys[ownerAt];
    event = keys[eventAt];
    if (acc.slice(2).includes(0)) return no('the fee payer is used by the deposit');
    // Parameters: amount u64, domain u32, mint recipient 32, destination caller 32, max fee u64, finality u32, hook (u32 length + bytes).
    if (data.length < 100) return no('the deposit is too short');
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const amount = view.getBigUint64(8, true);
    const domain = view.getUint32(16, true);
    const recipient = hex(data.subarray(20, 52));
    const caller = hex(data.subarray(52, 84));
    const maxFee = view.getBigUint64(84, true);
    const hookLen = view.getUint32(96, true);
    const hook = data.subarray(100);
    const fwd = '0'.repeat(24) + FORWARDER;
    if (domain !== 19 || recipient !== fwd || caller !== fwd) return no('the deposit does not go to the perps balance');
    if (amount <= 0n || maxFee >= amount || maxFee > 1_000_000n) return no('the deposit fee is not sensible');
    if (hookLen !== 56 || hook.length !== 56 || new TextDecoder().decode(hook.subarray(0, 12)) !== 'cctp-forward' || hex(hook.subarray(52, 56)) !== '00000000') return no('the deposit does not name a perps account');
  }
  // Nowhere else: the payer is index 0, so any other instruction naming it was refused above.
  if (burns !== 1) return no('exactly one deposit is allowed');
  if (cuPrice > MAX_CU_PRICE || cuLimit > MAX_CU_LIMIT) return no('the priority fee is above the cap');
  const costLamports = 5_000 * 3 + Math.ceil((cuPrice * cuLimit) / 1e6) + RECORD_RENT_LAMPORTS;
  return { ok: true, user, event, costLamports };
}

const borshVec = (b: Uint8Array): number[] => [b.length & 0xff, (b.length >> 8) & 0xff, (b.length >> 16) & 0xff, (b.length >>> 24) & 0xff, ...b];
const fromHex = (h: string): Uint8Array => Uint8Array.from((h.replace(/^0x/, '').match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** Circle's reclaim_event_account: closes the record and returns its rent to `payee`. Pure apart from web3 maths. */
export function reclaimInstruction(web3: typeof Web3, payee: Web3.PublicKey, event: Web3.PublicKey, attestationHex: string, messageHex: string): Web3.TransactionInstruction {
  const mt = new web3.PublicKey(MT_V2);
  const [transmitter] = web3.PublicKey.findProgramAddressSync([new TextEncoder().encode('message_transmitter')], mt);
  const data = Uint8Array.from([...fromHex(RECLAIM_TAG), ...borshVec(fromHex(attestationHex)), ...borshVec(fromHex(messageHex))]);
  return new web3.TransactionInstruction({
    programId: mt,
    keys: [
      { pubkey: payee, isSigner: true, isWritable: true },
      { pubkey: transmitter, isSigner: false, isWritable: true },
      { pubkey: event, isSigner: false, isWritable: true },
    ],
    data: data as unknown as Buffer,
  });
}
