/**
 * Buy on Base with USDC and no ETH (owner 2026-12-16). When the swap card's best route is a Uniswap V3 swap of USDC and the wallet
 * has no ETH for gas, the card offers this instead: the person signs ONE message (USDC's "receive with authorization", whose nonce
 * is the hash of their order) and /api/gasbuy has Aretia's Base wallet send it and pay the gas, taking the gas back in USDC
 * (contracts-evm/AretiaGasRouter.sol). Off until the server says it is set up (op 'terms').
 */
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { buildV3Swap, inspectV3Swap, type InspectedV3Swap } from '../swings/dex/evmV3.js';
import { EVM_V3_DEXES } from '../swings/dex/entries.js';

export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const SWAP_ROUTER = '0x2626664c2603336e57b271c5c0b26f421741e481';
const ORDER_TYPEHASH = keccak256(toHex('AretiaGasOrder(address from,uint256 amount,address tokenOut,uint256 minOut,uint256 maxFee,uint256 deadline,bytes32 salt,address router,uint256 chainId)'));

export interface GasTerms {
  chainId: number;
  usdc: string;
  swapRouter: string;
  gasRouter: string;
  relayer: string;
  /** Today's gas charge in USDC units (6 decimals). */
  fee: string;
}

interface Eip1193 {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}

let terms: { at: number; p: Promise<GasTerms | null> } | null = null;
/** The server's terms, kept a minute; null when buying without ETH is not set up or is paused. */
export function gasBuyTerms(): Promise<GasTerms | null> {
  if (terms && Date.now() - terms.at < 60_000) return terms.p;
  const p = fetch('/api/gasbuy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'terms' }) })
    .then(async (r) => (r.ok ? ((await r.json()) as GasTerms) : null))
    .catch(() => null);
  terms = { at: Date.now(), p };
  return p;
}

/** The single Uniswap V3 swap of Base USDC inside a prepared swap's payload, or null when this route cannot go without ETH. Pure. */
export function gasFreeSwap(payload: unknown, tokenOut: string): InspectedV3Swap | null {
  const seen = new Set<unknown>();
  const find = (x: unknown, depth: number): { to: string; data: string } | null => {
    if (!x || typeof x !== 'object' || depth > 4 || seen.has(x)) return null;
    seen.add(x);
    const o = x as Record<string, unknown>;
    if (typeof o.to === 'string' && typeof o.data === 'string') return { to: o.to, data: o.data };
    for (const v of Object.values(o)) {
      const f = find(v, depth + 1);
      if (f) return f;
    }
    return null;
  };
  const tx = find(payload, 0);
  if (!tx || tx.to.toLowerCase() !== SWAP_ROUTER) return null;
  const swap = inspectV3Swap(tx.data);
  if (!swap) return null;
  const t = swap.tokens.map((a) => a.toLowerCase());
  if (t[0] !== BASE_USDC || t[t.length - 1] !== tokenOut.toLowerCase()) return null;
  return swap;
}

export interface GasOrder {
  from: string;
  amount: bigint;
  tokenOut: string;
  minOut: bigint;
  maxFee: bigint;
  deadline: bigint;
  salt: `0x${string}`;
}

/** The nonce the person signs: the same hash AretiaGasRouter.orderNonce makes. Pure. */
export function orderNonce(o: GasOrder, gasRouter: string, chainId: number): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }],
      [ORDER_TYPEHASH, o.from as `0x${string}`, o.amount, o.tokenOut as `0x${string}`, o.minOut, o.maxFee, o.deadline, o.salt, gasRouter as `0x${string}`, SWAP_ROUTER, BigInt(chainId)],
    ),
  );
}

/**
 * The order and the swap for `amount` USDC: the same pools as the quoted route, spending the amount less today's gas charge, the
 * minimum scaled down by the same share. The person may pay up to half again today's charge if gas rises while they sign. Pure.
 */
export function planGasBuy(swap: InspectedV3Swap, amount: bigint, from: string, t: GasTerms, nowS: number, salt: `0x${string}`): { order: GasOrder; swapData: string } | null {
  const fee = BigInt(t.fee);
  if (fee >= amount || swap.amountIn <= 0n) return null;
  const spend = amount - fee;
  const minOut = (swap.minOut * spend) / swap.amountIn;
  if (minOut <= 0n) return null;
  const entry = EVM_V3_DEXES.find((e) => e.id === 'uniswap-v3-base');
  if (!entry) return null;
  const deadline = nowS + 600;
  const swapData = buildV3Swap(entry, { tokens: swap.tokens, fees: swap.fees, amountIn: spend, minOut, recipient: t.gasRouter, deadline: deadline - 60 }, nowS).data;
  const tokenOut = swap.tokens[swap.tokens.length - 1]!.toLowerCase();
  return { order: { from: from.toLowerCase(), amount, tokenOut, minOut, maxFee: (fee * 3n) / 2n, deadline: BigInt(deadline), salt }, swapData };
}

/** Signs the order in the person's wallet and has Aretia send it. Resolves to the transaction hash; throws a plain-words error. */
export async function runGasBuy(provider: Eip1193, account: string, swap: InspectedV3Swap, amount: bigint): Promise<{ hash: string; fee: bigint }> {
  const t = await gasBuyTerms();
  if (!t) throw new Error('Buying without ETH is not available right now.');
  const salt = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const plan = planGasBuy(swap, amount, account, t, Math.floor(Date.now() / 1000), salt);
  if (!plan) throw new Error('This amount is too small to cover the network fee.');
  const { order } = plan;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + t.chainId.toString(16) }] });
  } catch {
    // The wallet is on Base already, or will say so when signing.
  }
  const typed = {
    domain: { name: 'USD Coin', version: '2', chainId: t.chainId, verifyingContract: t.usdc },
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      ReceiveWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'ReceiveWithAuthorization',
    message: { from: order.from, to: t.gasRouter, value: order.amount.toString(), validAfter: '0', validBefore: order.deadline.toString(), nonce: orderNonce(order, t.gasRouter, t.chainId) },
  };
  const sig = String(await provider.request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(typed)] }));
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw new Error('The wallet did not return a signature.');
  let v = parseInt(sig.slice(130, 132), 16);
  if (v < 27) v += 27;
  const res = await fetch('/api/gasbuy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      op: 'send',
      order: { ...order, amount: order.amount.toString(), minOut: order.minOut.toString(), maxFee: order.maxFee.toString(), deadline: order.deadline.toString() },
      swapData: plan.swapData,
      v,
      r: sig.slice(0, 66),
      s: '0x' + sig.slice(66, 130),
    }),
  });
  const out = (await res.json().catch(() => ({}))) as { hash?: string; fee?: string; message?: string };
  if (!res.ok || !out.hash) throw new Error(out.message ?? 'The buy was not sent. Nothing left your wallet.');
  return { hash: out.hash, fee: BigInt(out.fee ?? t.fee) };
}
