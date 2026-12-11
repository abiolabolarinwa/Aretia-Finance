/**
 * USDC on Solana into the perps balance through Circle CCTP v2, the same route as from Arbitrum (cctp.ts): burn on Solana with a hook
 * to domain 19 (HyperEVM), BOTH the mint recipient and the destination caller set to Circle's CctpForwarder on HyperEVM, and hook data
 * naming the person's own perps account and dex 0. Circle mints and deposits it into HyperCore. Only Circle's fee is paid (quoted live
 * by Iris for Solana, domain 5, to HyperCore: about 0.25 USDC on 2026-12-11, no middleman margin).
 *
 * Accounts and seeds are those of Circle's Solana program `deposit_for_burn_with_hook` (circlefin/solana-cctp-contracts,
 * programs/v2/token-messenger-minter-v2, DepositForBurnContext, read 2026-12-11). The burn also creates a small event account, paid
 * for by the person (about 0.003 SOL of rent, which Circle's program lets them reclaim later). Pure: Solana's library is passed in.
 */
import type * as Web3 from '@solana/web3.js';
import { CCTP, forwardHookData, HYPEREVM_DOMAIN } from './cctp.js';

export const SOLANA_DOMAIN = 5;
export const TOKEN_MESSENGER_MINTER_V2 = 'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe';
export const MESSAGE_TRANSMITTER_V2 = 'CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC';
export const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
/** Standard finality: no protocol fee from Solana (Solana finalises in well under a minute). */
export const STANDARD_FINALITY = 2000;
/** sha256("global:deposit_for_burn_with_hook")[0..8], Anchor's instruction tag. */
export const DEPOSIT_FOR_BURN_WITH_HOOK_TAG = Uint8Array.from([0x6f, 0xf5, 0x3e, 0x83, 0xcc, 0x6c, 0xdf, 0x9b]);
/** When Circle's fee quote cannot be read. */
export const SOLANA_FALLBACK_MAX_FEE = 500_000n;
export const MIN_SOLANA_CCTP = 1_000_000n;

const u64 = (v: bigint): number[] => Array.from({ length: 8 }, (_, i) => Number((v >> BigInt(8 * i)) & 0xffn));
const u32 = (v: number): number[] => Array.from({ length: 4 }, (_, i) => (v >>> (8 * i)) & 0xff);
const hex = (h: string): number[] => (h.replace(/^0x/, '').match(/../g) ?? []).map((b) => parseInt(b, 16));

/** An EVM address left-padded to 32 bytes, as CCTP's bytes32 (and Solana's Pubkey) carries it. Pure. */
export function evm32(address: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error('Invalid address.');
  return Uint8Array.from([...new Array(12).fill(0), ...hex(address)]);
}

/** The instruction data: tag, then amount, domain 19, mint recipient, destination caller, max fee, finality and the hook. Pure. */
export function burnData(recipient: string, amount: bigint, maxFee: bigint): Uint8Array {
  if (amount <= 0n || maxFee < 0n || maxFee >= amount) throw new Error('The fee must be less than the amount.');
  const forwarder = evm32(CCTP.mainnet.forwarder);
  const hook = hex(forwardHookData(recipient));
  return Uint8Array.from([
    ...DEPOSIT_FOR_BURN_WITH_HOOK_TAG,
    ...u64(amount),
    ...u32(HYPEREVM_DOMAIN),
    ...forwarder,
    ...forwarder,
    ...u64(maxFee),
    ...u32(STANDARD_FINALITY),
    ...u32(hook.length),
    ...hook,
  ]);
}

/** The burn instruction. `event` is a fresh keypair's public key; it must sign too. */
export function burnInstruction(web3: typeof Web3, owner: Web3.PublicKey, event: Web3.PublicKey, recipient: string, amount: bigint, maxFee: bigint, rentPayer: Web3.PublicKey = owner): Web3.TransactionInstruction {
  const tmm = new web3.PublicKey(TOKEN_MESSENGER_MINTER_V2);
  const mt = new web3.PublicKey(MESSAGE_TRANSMITTER_V2);
  const mint = new web3.PublicKey(SOLANA_USDC);
  const pda = (program: Web3.PublicKey, ...seeds: (string | Uint8Array)[]): Web3.PublicKey =>
    web3.PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === 'string' ? new TextEncoder().encode(s) : s)), program)[0];
  const ata = pda(new web3.PublicKey(ATA_PROGRAM), owner.toBytes(), new web3.PublicKey(TOKEN_PROGRAM).toBytes(), mint.toBytes());
  const k = (pubkey: Web3.PublicKey, isSigner = false, isWritable = false): Web3.AccountMeta => ({ pubkey, isSigner, isWritable });
  return new web3.TransactionInstruction({
    programId: tmm,
    keys: [
      k(owner, true, false),
      k(rentPayer, true, true), // event rent payer (Aretia's fee payer on a gas-free deposit)
      k(pda(tmm, 'sender_authority')),
      k(ata, false, true),
      k(pda(tmm, 'denylist_account', owner.toBytes())),
      k(pda(mt, 'message_transmitter'), false, true),
      k(pda(tmm, 'token_messenger')),
      k(pda(tmm, 'remote_token_messenger', String(HYPEREVM_DOMAIN))),
      k(pda(tmm, 'token_minter')),
      k(pda(tmm, 'local_token', mint.toBytes()), false, true),
      k(mint, false, true),
      k(event, true, true),
      k(mt),
      k(tmm),
      k(new web3.PublicKey(TOKEN_PROGRAM)),
      k(web3.SystemProgram.programId),
      // #[event_cpi]
      k(pda(tmm, '__event_authority')),
      k(tmm),
    ],
    data: burnData(recipient, amount, maxFee) as unknown as Buffer,
  });
}

interface FeeRow {
  finalityThreshold?: number;
  minimumFee?: number;
  forwardFee?: { low?: number; med?: number; high?: number };
}
/** The fee cap at standard finality from Circle's quote: the forwarding fee (high) plus any protocol fee. Pure. */
export function solanaMaxFee(rows: unknown, amount: bigint): bigint | null {
  if (!Array.isArray(rows)) return null;
  const row = (rows as FeeRow[]).find((r) => r?.finalityThreshold === STANDARD_FINALITY);
  const forward = row?.forwardFee?.high ?? row?.forwardFee?.med;
  if (!row || typeof forward !== 'number' || !Number.isFinite(forward) || forward < 0) return null;
  const bps = typeof row.minimumFee === 'number' && row.minimumFee > 0 ? row.minimumFee : 0;
  return BigInt(Math.ceil(forward)) + (amount * BigInt(Math.ceil(bps * 100)) + 999_999n) / 1_000_000n;
}

export async function solanaMaxFeeFor(amount: bigint, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<{ maxFee: bigint; quoted: boolean }> {
  try {
    const res = await fetchImpl(`${CCTP.mainnet.iris}/v2/burn/USDC/fees/${SOLANA_DOMAIN}/${HYPEREVM_DOMAIN}?forward=true&hyperCoreDeposit=true`, { headers: { accept: 'application/json' } });
    if (res.ok) {
      const fee = solanaMaxFee(await res.json(), amount);
      if (fee !== null) return { maxFee: fee, quoted: true };
    }
  } catch {
    // the fallback below
  }
  return { maxFee: SOLANA_FALLBACK_MAX_FEE, quoted: false };
}
