/**
 * The last check inside the email / Google wallet, which signs without a pop-up. Whatever asked for the signature, it refuses the few requests that
 * hand over control of a wallet instead of making a trade: Aretia never makes them, and every wallet-draining scam does.
 * It does not judge prices or amounts (the swap's own checks do), and it cannot protect against someone who controls the page itself.
 */
import type * as Web3 from '@solana/web3.js';

const SYSTEM = '11111111111111111111111111111111';
const TOKEN = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']);

/** Why this Solana transaction must not be signed, or null. Reads the program calls, so accounts behind lookup tables do not hide them. */
export function solanaRefusal(tx: Web3.VersionedTransaction): string | null {
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  for (const ix of tx.message.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    const d = ix.data;
    // A program must be named in the transaction itself; anything else cannot be read here.
    if (!program) return 'it calls a program that cannot be read';
    if (program === SYSTEM && d.length >= 4) {
      const kind = new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(0, true);
      if (kind === 1 || kind === 10) return 'it would hand your wallet to another program';
      if (kind === 7) return 'it would hand over control of an account';
    }
    if (TOKEN.has(program)) {
      if (d[0] === 4 || d[0] === 13) return 'it would let someone else spend your tokens';
      // SetAuthority: 0 (minting) and 1 (freezing) are what a token's creator gives up at launch; 2 (owner) and 3 (close) are the account itself.
      if (d[0] === 6 && (d[1] === 2 || d[1] === 3)) return 'it would give your token account to someone else';
    }
  }
  return null;
}

/** Signing calls no part of Aretia uses: blind hashes, raw transactions and account delegation. */
const METHODS = new Set(['eth_sign', 'eth_signtransaction', 'eth_sendrawtransaction', 'secp256k1_sign', 'eth_sign7702authorization', 'eth_signauthorization', 'wallet_grantpermissions']);
/** Signatures that let someone else spend tokens or NFTs later, with no transaction to see. */
const TYPED = /^(Permit|PermitSingle|PermitBatch|PermitTransferFrom|PermitBatchTransferFrom|OrderComponents|BulkOrder|Order|ForwardRequest|MetaTransaction)$/;
/** setApprovalForAll, increaseAllowance, transferOwnership. */
const CALLS = new Set(['0xa22cb465', '0x39509351', '0xf2fde38b']);

/** Why this Ethereum-style request must not be signed, or null. */
export function evmRefusal(method: string, params: unknown): string | null {
  const m = method.toLowerCase();
  if (METHODS.has(m)) return 'it asks for a blind signature';
  const list = Array.isArray(params) ? (params as unknown[]) : [];
  if (m.startsWith('eth_signtypeddata')) {
    let typed: unknown = list[1];
    if (typeof typed === 'string') {
      try {
        typed = JSON.parse(typed);
      } catch {
        return 'the message cannot be read';
      }
    }
    const kind = (typed as { primaryType?: unknown } | null | undefined)?.primaryType;
    if (typeof kind !== 'string') return 'the message cannot be read';
    if (TYPED.test(kind)) return 'it would let someone else spend your tokens later';
  }
  if (m === 'eth_sendtransaction') {
    const tx = list[0] as { data?: unknown; input?: unknown; authorizationList?: unknown } | undefined;
    if (tx?.authorizationList !== undefined) return 'it would hand your wallet to a contract';
    for (const data of [tx?.data, tx?.input]) if (typeof data === 'string' && CALLS.has(data.slice(0, 10).toLowerCase())) return 'it would let someone else move your assets';
  }
  return null;
}

export class SignRefused extends Error {
  constructor(why: string) {
    super(`Blocked to protect your money: ${why}. Nothing was signed.`);
    this.name = 'SignRefused';
  }
}
