/**
 * USDC on Solana straight into the Hyperliquid perps balance, through Relay (relay.link), asked through Aretia's /api/relay-move
 * (action "solana-quote"; the server fixes the source token, the destination and the trade type).
 *
 * Relay answers with one Solana instruction set for the person to sign. Before anything reaches the wallet, checkSolanaMove makes
 * sure the answer is what was asked: Solana USDC in, exactly the amount typed, perps USDC out to this same perps account, at least
 * 95% of the amount arriving, one transaction step whose only signer is the person's own Solana wallet, and only Relay's program
 * and Solana's standard programs called. Anything else is refused. Pure.
 */

export const SOLANA_RELAY_CHAIN_ID = 792703809;
export const HYPERLIQUID_RELAY_CHAIN_ID = 1337;
export const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** Relay's perps USDC on Hyperliquid (8 decimals). */
export const PERPS_USDC = '0x00000000000000000000000000000000';
/** Relay's Solana deposit program, read from its quotes on 2026-12-10. A quote calling any other non-standard program is refused. */
export const RELAY_SOLANA_PROGRAM = '99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2';
export const ALLOWED_SOLANA_PROGRAMS: ReadonlySet<string> = new Set([
  RELAY_SOLANA_PROGRAM,
  'ComputeBudget111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xXWBo1o3RzWXWxNcuR',
  '11111111111111111111111111111111',
]);
/** Least share of the amount that must arrive, in basis points. */
export const MIN_ARRIVE_BPS = 9_500n;
/** Relay's smallest sensible move; below this its fee eats the amount. */
export const MIN_SOLANA_MOVE = 5_000_000n;

export interface SolanaIx {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  /** Hex. */
  data: string;
}
export interface CheckedSolanaMove {
  requestId: string;
  instructions: SolanaIx[];
  lookupTables: string[];
  /** In 6-decimal USDC units. */
  expectedOut: bigint;
  minOut: bigint;
  feeUsd: number | null;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const HEX = /^(0x)?[0-9a-fA-F]*$/;

/**
 * The least that must arrive: 95% of the amount, but small moves may lose up to $1 (Relay's fees are partly fixed, and a first
 * move may pay for setting up accounts), and never more than 15%.
 */
export function leastToArrive(amount: bigint): bigint {
  const pct = (amount * MIN_ARRIVE_BPS) / 10_000n;
  const dollar = amount - 1_000_000n;
  const floor = (amount * 8_500n) / 10_000n;
  const least = pct < dollar ? pct : dollar;
  return least > floor ? least : floor;
}
const six = (u: bigint): string => `${u / 1_000_000n}.${(u % 1_000_000n).toString().padStart(6, '0').slice(0, 2)}`;

/** Perps USDC (8 decimals) to 6-decimal units. */
const perpsToSix = (v: bigint): bigint => v / 100n;

export function checkSolanaMove(json: unknown, amount: bigint, solanaUser: string, account: string): CheckedSolanaMove {
  const bad = (why: string): never => {
    throw new Error(`${why} Nothing was sent.`);
  };
  const j = (json ?? {}) as Record<string, unknown>;
  const d = (j.details ?? {}) as Record<string, unknown>;
  const cin = (d.currencyIn ?? {}) as Record<string, unknown>;
  const cout = (d.currencyOut ?? {}) as Record<string, unknown>;
  const curIn = (cin.currency ?? {}) as Record<string, unknown>;
  const curOut = (cout.currency ?? {}) as Record<string, unknown>;
  if (Number(curIn.chainId) !== SOLANA_RELAY_CHAIN_ID || curIn.address !== SOLANA_USDC_MINT) bad('Relay would take a different token than USDC on Solana.');
  if (String(cin.amount) !== amount.toString()) bad('Relay quoted a different amount.');
  if (Number(curOut.chainId) !== HYPERLIQUID_RELAY_CHAIN_ID || String(curOut.address).toLowerCase() !== PERPS_USDC) bad('Relay would pay something other than perps USDC.');
  if (String(d.recipient ?? '').toLowerCase() !== account.toLowerCase()) bad('Relay would pay a different account.');
  let out: bigint;
  let min: bigint;
  try {
    out = perpsToSix(BigInt(String(cout.amount)));
    min = perpsToSix(BigInt(String(cout.minimumAmount ?? cout.amount)));
  } catch {
    return bad('Relay gave an unreadable amount.');
  }
  if (min < leastToArrive(amount)) bad(`Relay would deliver at least ${six(min)} of ${six(amount)} USDC, more than this page allows to lose on a move.`);

  const steps = Array.isArray(j.steps) ? (j.steps as Record<string, unknown>[]) : [];
  if (steps.length !== 1 || steps[0]!.kind !== 'transaction') bad('Relay asked for steps this page does not know.');
  const step = steps[0]!;
  const requestId = String(step.requestId ?? '');
  if (!/^0x[0-9a-fA-F]{64}$/.test(requestId)) bad('Relay gave no request id.');
  const items = Array.isArray(step.items) ? (step.items as Record<string, unknown>[]) : [];
  if (items.length !== 1) bad('Relay asked for more than one transaction.');
  const data = (items[0]!.data ?? {}) as Record<string, unknown>;
  const rawIxs = Array.isArray(data.instructions) ? (data.instructions as Record<string, unknown>[]) : [];
  if (rawIxs.length === 0 || rawIxs.length > 12) bad('Relay gave an unexpected transaction.');
  let relayCalled = false;
  const instructions: SolanaIx[] = rawIxs.map((ix) => {
    const programId = String(ix.programId ?? '');
    if (!ALLOWED_SOLANA_PROGRAMS.has(programId)) bad('Relay\'s transaction calls a program this page does not trust.');
    if (programId === RELAY_SOLANA_PROGRAM) relayCalled = true;
    const keys = (Array.isArray(ix.keys) ? (ix.keys as Record<string, unknown>[]) : []).map((k) => {
      const pubkey = String(k.pubkey ?? '');
      if (!BASE58.test(pubkey)) bad('Relay gave an unreadable account.');
      const isSigner = k.isSigner === true;
      if (isSigner && pubkey !== solanaUser) bad('Relay\'s transaction needs a signer other than your wallet.');
      return { pubkey, isSigner, isWritable: k.isWritable === true };
    });
    const hex = String(ix.data ?? '');
    if (!HEX.test(hex) || hex.replace(/^0x/, '').length % 2 !== 0) bad('Relay gave unreadable instruction data.');
    return { programId, keys, data: hex.replace(/^0x/, '') };
  });
  if (!relayCalled) bad('Relay\'s transaction does not call Relay.');
  const tables = Array.isArray(data.addressLookupTableAddresses) ? (data.addressLookupTableAddresses as unknown[]).map(String) : [];
  if (tables.some((t) => !BASE58.test(t)) || tables.length > 4) bad('Relay gave unreadable lookup tables.');
  const fees = (j.fees ?? {}) as Record<string, Record<string, unknown>>;
  const feeUsd = Number(fees.relayer?.amountUsd);
  return { requestId, instructions, lookupTables: tables, expectedOut: out, minOut: min, feeUsd: Number.isFinite(feeUsd) ? feeUsd : null };
}
