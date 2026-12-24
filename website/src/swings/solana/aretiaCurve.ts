/**
 * Aretia's own Solana bonding curve (program/aretia-curve) as a venue of the Aretia Solana router, so a token still on its curve can be
 * bought and sold with USDC or USDT, not only SOL: the router goes USDC -> SOL in a pool, then SOL -> token on the curve (and back the
 * other way for a sale), in one transaction the user signs once. With the gas-free sponsor the user needs no SOL at all.
 *
 * The curve takes and pays native SOL, not wrapped SOL. A buy therefore first unwraps the SOL the route delivered into the wSOL account
 * (the account is closed, its SOL returns to the user, then it is opened empty again so the route's own closing step still finds it). A
 * sale pays SOL straight to the user; the least it can pay (the step's floor) is then wrapped into the wSOL account, so a next hop
 * (SOL -> USDC) has it to sell, and a sale that ends in SOL has it unwrapped again by the route's closing step.
 *
 * The price is Aretia's own exact maths (walletCurveCore.ts, the same as the program's), and the whole transaction is still simulated on
 * the real program before it is offered. The curve charges its own 0.58% fee to Aretia inside every trade, so the router adds no second
 * Aretia fee to a trade of a curve token (see `aretiaCurveTrading`).
 *
 * Only while the curve is trading. A sold-out or migrated token is served by its Meteora pool.
 */
import type * as Web3 from '@solana/web3.js';
import { ataAddress, createAtaIdempotentInstruction, solTransferInstruction, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '../../scripts/walletTools.js';
import { parseCurveAccount, quoteBuy, quoteSell, type CurveMath } from '../../scripts/walletCurveCore.js';
import { buyInstruction, curveAddress, sellInstruction } from '../../scripts/walletCurveTx.js';
import { normalizeTokenRef } from '../core/token.js';
import { SwingsError, type TokenRef } from '../core/types.js';
import type { LiquidityPool } from '../engine/types.js';
import { closeAccount, syncNative } from './builder.js';
import type { SolRpc } from './raydiumCpmm.js';

export const ARETIA_CURVE_DEX = 'aretia-curve';
const WSOL = 'So11111111111111111111111111111111111111112';

const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export class AretiaCurveAdapter {
  constructor(
    private readonly web3: typeof Web3,
    private readonly rpc: SolRpc,
    readonly program: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** The curve of `mint` while it is trading with tokens left, or null. */
  async trading(mint: string): Promise<{ address: string; pool: LiquidityPool } | null> {
    const address = curveAddress(this.web3, this.program, mint);
    const res = await this.rpc<{ value: { data: [string, string]; owner: string } | null }>('getAccountInfo', [address, { encoding: 'base64', commitment: 'confirmed' }]);
    const acc = res.value;
    if (!acc) return null;
    const s = parseCurveAccount(this.web3, acc.owner, this.program, fromBase64(acc.data[0]));
    if (!s || s.mint !== mint || s.status !== 'trading' || s.realTok === 0n) return null;
    return {
      address,
      pool: {
        ref: { chain: 'solana', dex: ARETIA_CURVE_DEX, address },
        model: 'constant-product',
        token0: { chain: 'solana', address: mint },
        token1: { chain: 'solana', address: WSOL },
        reserve0: s.realTok,
        reserve1: s.realSol,
        feePpm: s.feeBps * 100,
        updatedAt: this.now(),
        block: null,
        status: 'active',
        extra: { vSol: String(s.vSol), vTok: String(s.vTok), realSol: String(s.realSol), realTok: String(s.realTok), curveTokens: String(s.curveTokens), feeBps: String(s.feeBps) },
      },
    };
  }

  /** The curve of a token against SOL, in either order. */
  async getPools(a: TokenRef, b: TokenRef): Promise<LiquidityPool[]> {
    const ta = normalizeTokenRef('solana', a.address);
    const tb = normalizeTokenRef('solana', b.address);
    if (!ta || !tb || ta.address === tb.address) throw new SwingsError('invalid', 'Invalid token pair.');
    const mint = ta.address === WSOL ? tb.address : tb.address === WSOL ? ta.address : null;
    if (!mint) return [];
    const t = await this.trading(mint);
    return t ? [t.pool] : [];
  }
}

const mathOf = (pool: LiquidityPool): { c: CurveMath; curveTokens: bigint; feeBps: number } | null => {
  const x = pool.extra;
  if (!x?.vSol || !x.vTok || !x.realSol || !x.realTok || !x.curveTokens || !x.feeBps) return null;
  return { c: { vSol: BigInt(x.vSol), vTok: BigInt(x.vTok), realSol: BigInt(x.realSol), realTok: BigInt(x.realTok) }, curveTokens: BigInt(x.curveTokens), feeBps: Number(x.feeBps) };
};

/** What a trade on the curve gives, by the program's own maths: tokens for SOL in, or SOL (after the fee) for tokens in. 0n when it cannot. */
export function quoteAretiaCurve(pool: LiquidityPool, tokenIn: TokenRef, amountIn: bigint): bigint {
  const m = mathOf(pool);
  if (!m || amountIn <= 0n) return 0n;
  if (tokenIn.address === WSOL) return quoteBuy(m.c, amountIn, m.feeBps)?.tokensOut ?? 0n;
  if (tokenIn.address === pool.token0.address) return quoteSell(m.c, m.curveTokens, amountIn, m.feeBps)?.net ?? 0n;
  return 0n;
}

/**
 * The instructions of one curve step. Buying: unwrap the delivered SOL, then `buy` with exactly `amountIn` lamports and at least `minOut`
 * tokens. Selling: `sell` exactly `amountIn` tokens for at least `minOut` lamports, then wrap those `minOut` lamports for what follows.
 * The program enforces both floors.
 */
export function aretiaCurveInstructions(web3: typeof Web3, program: string, user: string, pool: LiquidityPool, tokenIn: TokenRef, inAccount: string, outAccount: string, amountIn: bigint, minOut: bigint): Web3.TransactionInstruction[] {
  if (pool.ref.dex !== ARETIA_CURVE_DEX) throw new SwingsError('invalid', 'This pool cannot be swapped by the Aretia curve builder.');
  if (amountIn <= 0n) throw new SwingsError('invalid', 'The amount must be above zero.');
  if (minOut <= 0n) throw new SwingsError('invalid', 'A swap needs a minimum output above zero.');
  const mint = pool.token0.address;
  if (pool.ref.address !== curveAddress(web3, program, mint)) throw new SwingsError('invalid', 'The curve address does not belong to this token.');
  const tokenAccount = ataAddress(web3, user, mint, TOKEN_2022_PROGRAM_ID);
  const wsolAccount = ataAddress(web3, user, WSOL, TOKEN_PROGRAM_ID);
  if (tokenIn.address === mint) {
    if (inAccount !== tokenAccount || outAccount !== wsolAccount) throw new SwingsError('invalid', 'The accounts of this curve sale are not the expected ones.');
    return [sellInstruction(web3, program, user, mint, amountIn, minOut), solTransferInstruction(web3, user, outAccount, minOut), syncNative(web3, outAccount)];
  }
  if (tokenIn.address !== WSOL) throw new SwingsError('invalid', 'The input token is not in this curve.');
  if (inAccount !== wsolAccount || outAccount !== tokenAccount) throw new SwingsError('invalid', 'The accounts of this curve buy are not the expected ones.');
  return [closeAccount(web3, inAccount, user, user), createAtaIdempotentInstruction(web3, user, inAccount, user, WSOL, TOKEN_PROGRAM_ID), buyInstruction(web3, program, user, mint, amountIn, minOut)];
}
