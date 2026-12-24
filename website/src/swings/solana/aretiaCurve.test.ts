import * as web3 from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { CURVE_ACCOUNT_DISCRIMINATOR, CURVE_ACCOUNT_SIZE, deriveCurve, quoteBuy, quoteSell, startOf, type CurveMath } from '../../scripts/walletCurveCore.js';
import { curveAddress } from '../../scripts/walletCurveTx.js';
import { ataAddress, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '../../scripts/walletTools.js';
import { AretiaCurveAdapter, aretiaCurveInstructions, quoteAretiaCurve } from './aretiaCurve.js';

const PROGRAM = 'HCEGiSZhn3fQRWB4SzetWbgtWpjQvAsdTrC2nHj3mz84';
const WSOL = 'So11111111111111111111111111111111111111112';
const MINT = web3.Keypair.generate().publicKey.toBase58();
const USER = web3.Keypair.generate().publicKey.toBase58();
const CURVE = curveAddress(web3, PROGRAM, MINT);
const USER_TOKEN = ataAddress(web3, USER, MINT, TOKEN_2022_PROGRAM_ID);
const USER_WSOL = ataAddress(web3, USER, WSOL, TOKEN_PROGRAM_ID);

const d = deriveCurve(1_000_000_000_000_000n, 85_000_000_000n)!;
const after = (c: CurveMath, lamports: bigint): CurveMath => quoteBuy(c, lamports, 58)!.next;
const math = after(startOf(d), 2_000_000_000n);

function curveBytes(status: number, c: CurveMath, mint = MINT): Uint8Array {
  const data = new Uint8Array(CURVE_ACCOUNT_SIZE);
  const v = new DataView(data.buffer);
  data.set(CURVE_ACCOUNT_DISCRIMINATOR, 0);
  let at = 8;
  data[at++] = 255;
  data[at++] = 254;
  data[at++] = status;
  data.set(web3.Keypair.generate().publicKey.toBytes(), at);
  at += 32;
  data.set(new web3.PublicKey(mint).toBytes(), at);
  at += 32;
  v.setUint16(at, 58, true);
  at += 2;
  for (const x of [85_000_000_000n, d.vSol0, d.curveTokens, d.lpTokens, c.vSol, c.vTok, c.realSol, c.realTok]) {
    v.setBigUint64(at, x, true);
    at += 8;
  }
  return data;
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const rpcWith = (acc: { owner: string; data: Uint8Array } | null) =>
  (async (method: string) => {
    expect(method).toBe('getAccountInfo');
    return { value: acc ? { owner: acc.owner, data: [b64(acc.data), 'base64'] } : null };
  }) as never;

describe('Aretia curve venue', () => {
  it('finds a trading curve against SOL, in either order, with the reserves read from the chain', async () => {
    const a = new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(0, math) }), PROGRAM, () => 1);
    for (const pair of [[{ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL }], [{ chain: 'solana', address: WSOL }, { chain: 'solana', address: MINT }]] as const) {
      const pools = await a.getPools(pair[0], pair[1]);
      expect(pools).toHaveLength(1);
      expect(pools[0]!.ref).toEqual({ chain: 'solana', dex: 'aretia-curve', address: CURVE });
      expect(pools[0]!.reserve0).toBe(math.realTok);
      expect(pools[0]!.reserve1).toBe(math.realSol);
    }
  });

  it('offers nothing for a sold-out or migrated curve, an account owned by another program, a pair without SOL, or no account', async () => {
    expect(await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(1, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL })).toEqual([]);
    expect(await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(2, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL })).toEqual([]);
    expect(await new AretiaCurveAdapter(web3, rpcWith({ owner: USER, data: curveBytes(0, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL })).toEqual([]);
    expect(await new AretiaCurveAdapter(web3, rpcWith(null), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL })).toEqual([]);
    const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(await new AretiaCurveAdapter(web3, rpcWith(null), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: usdc })).toEqual([]);
  });

  it('prices a buy and a sale exactly as the program does', async () => {
    const [pool] = await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(0, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL });
    expect(quoteAretiaCurve(pool!, { chain: 'solana', address: WSOL }, 500_000_000n)).toBe(quoteBuy(math, 500_000_000n, 58)!.tokensOut);
    expect(quoteAretiaCurve(pool!, { chain: 'solana', address: MINT }, 1_000_000_000n)).toBe(quoteSell(math, d.curveTokens, 1_000_000_000n, 58)!.net);
    expect(quoteAretiaCurve(pool!, { chain: 'solana', address: USER }, 1n)).toBe(0n);
  });

  it('a buy unwraps the SOL the route delivered, then buys with exactly that much and a floor', async () => {
    const [pool] = await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(0, math) }), PROGRAM).getPools({ chain: 'solana', address: WSOL }, { chain: 'solana', address: MINT });
    const ixs = aretiaCurveInstructions(web3, PROGRAM, USER, pool!, { chain: 'solana', address: WSOL }, USER_WSOL, USER_TOKEN, 400_000_000n, 7n);
    expect(ixs.map((i) => i.programId.toBase58())).toEqual([TOKEN_PROGRAM_ID, 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', PROGRAM]);
    expect(ixs[0]!.data[0]).toBe(9); // close the wSOL account to the user
    const buy = ixs[2]!;
    expect(buy.keys[0]!.pubkey.toBase58()).toBe(USER);
    expect(buy.keys[5]!.pubkey.toBase58()).toBe(USER_TOKEN);
    expect(Buffer.from(buy.data).readBigUInt64LE(8)).toBe(400_000_000n);
    expect(Buffer.from(buy.data).readBigUInt64LE(16)).toBe(7n);
  });

  it('a sale sells exactly the tokens, then wraps the SOL floor for the next hop', async () => {
    const [pool] = await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(0, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL });
    const ixs = aretiaCurveInstructions(web3, PROGRAM, USER, pool!, { chain: 'solana', address: MINT }, USER_TOKEN, USER_WSOL, 1_000n, 900n);
    expect(ixs.map((i) => i.programId.toBase58())).toEqual([PROGRAM, '11111111111111111111111111111111', TOKEN_PROGRAM_ID]);
    expect(Buffer.from(ixs[0]!.data).readBigUInt64LE(8)).toBe(1_000n);
    expect(Buffer.from(ixs[0]!.data).readBigUInt64LE(16)).toBe(900n);
    expect(ixs[1]!.keys[1]!.pubkey.toBase58()).toBe(USER_WSOL);
    expect(Buffer.from(ixs[1]!.data).readBigUInt64LE(4)).toBe(900n);
    expect(ixs[2]!.data[0]).toBe(17); // sync native
  });

  it('refuses accounts that are not the user\u2019s own, a zero floor, and a curve address of another token', async () => {
    const [pool] = await new AretiaCurveAdapter(web3, rpcWith({ owner: PROGRAM, data: curveBytes(0, math) }), PROGRAM).getPools({ chain: 'solana', address: MINT }, { chain: 'solana', address: WSOL });
    const other = web3.Keypair.generate().publicKey.toBase58();
    expect(() => aretiaCurveInstructions(web3, PROGRAM, USER, pool!, { chain: 'solana', address: WSOL }, other, USER_TOKEN, 1n, 1n)).toThrow();
    expect(() => aretiaCurveInstructions(web3, PROGRAM, USER, pool!, { chain: 'solana', address: MINT }, USER_TOKEN, other, 1n, 1n)).toThrow();
    expect(() => aretiaCurveInstructions(web3, PROGRAM, USER, pool!, { chain: 'solana', address: WSOL }, USER_WSOL, USER_TOKEN, 1n, 0n)).toThrow();
    const wrong = { ...pool!, ref: { ...pool!.ref, address: other } };
    expect(() => aretiaCurveInstructions(web3, PROGRAM, USER, wrong, { chain: 'solana', address: WSOL }, USER_WSOL, USER_TOKEN, 1n, 1n)).toThrow();
  });
});
