/**
 * /api/gasbuy: buy a token on Base with USDC and no ETH (owner 2026-12-16). The person signs one USDC "receive with authorization"
 * whose nonce is the hash of their order (contracts-evm/AretiaGasRouter.sol); Aretia's Base hot wallet (the relayer) sends it and
 * pays the gas, and the contract takes the gas back in USDC, never more than the person signed.
 *
 *   op 'terms' -> the contracts, the relayer and today's gas charge in USDC (6 decimals), or 503 when it is not set up.
 *   op 'send'  -> { order, swapData, v, r, s }: checked here, run once as a dry run, then signed and sent. Answers the transaction hash.
 *
 * Off unless BASE_RELAYER_KEY (the relayer's private key, 0x hex) and GAS_ROUTER_BASE (the deployed AretiaGasRouter) are set.
 * Before the relayer spends anything: the order is well formed and small enough, the fee is today's charge and within what was
 * signed, every swap in swapData is a Uniswap V3 swap of USDC into the ordered token that pays the gas router and together spends
 * exactly the amount less the fee, and the whole call succeeds as an eth_call from the relayer. The contract checks the rest
 * (the signature, the minimum out) itself. UNAUDITED; never tried with real money.
 */
import { encodeFunctionData, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { inspectV3Swaps } from '../src/swings/dex/evmV3.js';
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export const BASE_CHAIN_ID = 8453;
export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
/** Uniswap SwapRouter02 on Base: the one router the gas router is deployed with. */
export const BASE_SWAP_ROUTER = '0x2626664c2603336e57b271c5c0b26f421741e481';
const DEFAULT_RPC = 'https://mainnet.base.org';
/** Gas a buy uses at most (the USDC pull, the fee, one or two pools, the transfer out), with room. */
const GAS_UNITS = 450_000n;
const PRICE_SLACK = 1.2;
const MARGIN_USD = 0.02;
/** Above this the relayer will not front the gas: something is wrong with the network or the price. */
const MAX_CHARGE_USD = 1;
const MAX_ORDER_USD = 1000;
const MAX_DEADLINE_S = 1800;

export interface GasBuyEnv extends ProxyEnv {
  BASE_RELAYER_KEY?: string;
  GAS_ROUTER_BASE?: string;
  BASE_RPC_URL?: string;
}

export interface GasBuyInput {
  method: string;
  origin: string | null;
  ip: string;
  body: unknown;
  env: GasBuyEnv;
  fetchImpl: typeof fetch;
  now: number;
}

export interface Order {
  from: string;
  amount: bigint;
  tokenOut: string;
  minOut: bigint;
  maxFee: bigint;
  deadline: bigint;
  salt: string;
}

const ROUTER_ABI = parseAbi([
  'function buy((address from,uint256 amount,address tokenOut,uint256 minOut,uint256 maxFee,uint256 deadline,bytes32 salt) o, uint256 fee, bytes swapData, uint8 v, bytes32 r, bytes32 s) returns (uint256)',
]);

const json = (status: number, data: unknown) => ({ status, body: JSON.stringify(data), headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const isAddr = (a: unknown): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
const isB32 = (a: unknown): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{64}$/.test(a);
const big = (x: unknown): bigint | null => {
  if (typeof x !== 'string' || !/^\d{1,40}$/.test(x)) return null;
  return BigInt(x);
};

/** The order from JSON (numbers as decimal strings), or null when anything is missing or malformed. Pure. */
export function parseOrder(x: unknown): Order | null {
  if (typeof x !== 'object' || x === null) return null;
  const o = x as Record<string, unknown>;
  const amount = big(o.amount);
  const minOut = big(o.minOut);
  const maxFee = big(o.maxFee);
  const deadline = big(o.deadline);
  if (!isAddr(o.from) || !isAddr(o.tokenOut) || !isB32(o.salt) || amount === null || minOut === null || maxFee === null || deadline === null) return null;
  return { from: o.from.toLowerCase(), amount, tokenOut: o.tokenOut.toLowerCase(), minOut, maxFee, deadline, salt: o.salt };
}

/** The gas charge in USDC units: the most the buy can cost in ETH, in dollars, with slack and a small margin. Pure. */
export const chargeUnits = (gasPriceWei: bigint, ethUsd: number): bigint => BigInt(Math.ceil(((Number(GAS_UNITS * gasPriceWei) / 1e18) * ethUsd * PRICE_SLACK + MARGIN_USD) * 1e6));

/** Every rule on the order and its swaps that needs no network. Returns why not, or null when it passes. Pure. */
export function checkOrder(o: Order, fee: bigint, swapData: string, gasRouter: string, nowS: number): string | null {
  if (o.tokenOut === BASE_USDC) return 'USDC cannot buy USDC';
  if (o.amount <= 0n || o.amount > BigInt(MAX_ORDER_USD) * 1_000_000n) return `orders are between $0 and $${MAX_ORDER_USD}`;
  if (o.minOut <= 0n) return 'the order needs a minimum to receive';
  if (fee > o.maxFee) return 'the gas charge is above what was signed';
  if (fee >= o.amount) return 'the order is smaller than the gas charge';
  if (o.deadline <= BigInt(nowS) || o.deadline > BigInt(nowS + MAX_DEADLINE_S)) return 'the order has expired or runs too long';
  const swaps = inspectV3Swaps(swapData);
  if (!swaps || swaps.length === 0) return 'the swap is not a Uniswap V3 swap';
  let total = 0n;
  for (const s of swaps) {
    const tokens = s.tokens.map((t) => t.toLowerCase());
    if (s.recipient.toLowerCase() !== gasRouter.toLowerCase()) return 'the swap must pay the gas router';
    if (tokens[0] !== BASE_USDC || tokens[tokens.length - 1] !== o.tokenOut) return 'the swap must sell USDC for the ordered token';
    if (BigInt(s.deadline) > o.deadline + 60n) return 'the swap outlives the order';
    total += s.amountIn;
  }
  if (total !== o.amount - fee) return 'the swap must spend the order less the gas charge';
  return null;
}

let ethPrice: { at: number; usd: number } | null = null;
/** ETH in dollars from Hyperliquid's free public prices, kept a minute (like SOL in _sponsor.ts). */
async function ethUsd(fetchImpl: typeof fetch, now: number): Promise<number> {
  if (ethPrice && now - ethPrice.at < 60_000) return ethPrice.usd;
  const res = await fetchImpl('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }), signal: AbortSignal.timeout(6000) });
  const usd = Number(((await res.json()) as Record<string, string>).ETH);
  if (!Number.isFinite(usd) || usd <= 0) throw new Error('no ETH price');
  ethPrice = { at: now, usd };
  return usd;
}

async function rpc<T>(input: GasBuyInput, method: string, params: unknown[]): Promise<T> {
  const res = await input.fetchImpl(input.env.BASE_RPC_URL || DEFAULT_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  const out = (await res.json()) as { result?: T; error?: { message?: string } };
  if (out.error || out.result === undefined) throw new Error(out.error?.message ?? `${method} failed`);
  return out.result;
}

export async function handleGasBuy(input: GasBuyInput) {
  if (input.method !== 'POST') return json(405, { error: 'method' });
  if (!isOriginAllowed(input.origin, input.env)) return json(403, { error: 'origin' });
  const key = input.env.BASE_RELAYER_KEY;
  const gasRouter = input.env.GAS_ROUTER_BASE;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key) || !isAddr(gasRouter)) return json(503, { error: 'not-configured' });
  const relayer = privateKeyToAccount(key as `0x${string}`);
  const body = (typeof input.body === 'object' && input.body !== null ? input.body : {}) as Record<string, unknown>;

  let fee: bigint;
  let gasPrice: bigint;
  try {
    gasPrice = BigInt(await rpc<string>(input, 'eth_gasPrice', []));
    fee = chargeUnits(gasPrice, await ethUsd(input.fetchImpl, input.now));
  } catch {
    return json(503, { error: 'price', message: 'Buying without ETH is paused for a moment. Try again shortly.' });
  }
  if (fee > BigInt(MAX_CHARGE_USD * 1e6)) return json(503, { error: 'busy', message: 'Base is unusually busy right now. Try again shortly.' });

  if (body.op === 'terms') return json(200, { chainId: BASE_CHAIN_ID, usdc: BASE_USDC, swapRouter: BASE_SWAP_ROUTER, gasRouter: gasRouter.toLowerCase(), relayer: relayer.address.toLowerCase(), fee: fee.toString() });
  if (body.op !== 'send') return json(400, { error: 'bad-request' });
  if (overLimit(`gasbuy:${input.ip}`, input.now, 20)) return json(429, { error: 'rate-limit', message: 'Too many buys at once. Wait a moment.' });

  const order = parseOrder(body.order);
  const swapData = typeof body.swapData === 'string' && /^0x[0-9a-fA-F]*$/.test(body.swapData) && body.swapData.length < 6000 ? body.swapData : null;
  const v = typeof body.v === 'number' && (body.v === 27 || body.v === 28) ? body.v : null;
  if (!order || !swapData || v === null || !isB32(body.r) || !isB32(body.s)) return json(400, { error: 'bad-request' });
  // The fee charged is today's, unless the person signed less (the price moved while they signed): then the buy waits.
  const why = checkOrder(order, fee, swapData, gasRouter, Math.floor(input.now / 1000));
  if (why) return json(400, { error: 'refused', message: why });

  const data = encodeFunctionData({
    abi: ROUTER_ABI,
    functionName: 'buy',
    args: [{ from: order.from as `0x${string}`, amount: order.amount, tokenOut: order.tokenOut as `0x${string}`, minOut: order.minOut, maxFee: order.maxFee, deadline: order.deadline, salt: order.salt as `0x${string}` }, fee, swapData as `0x${string}`, v, body.r as `0x${string}`, body.s as `0x${string}`],
  });
  const call = { from: relayer.address, to: gasRouter, data };
  let gas: bigint;
  try {
    // The dry run: if the signature, the swap or the minimum would fail, nothing is sent and no gas is spent.
    await rpc<string>(input, 'eth_call', [call, 'latest']);
    gas = (BigInt(await rpc<string>(input, 'eth_estimateGas', [call])) * 12n) / 10n;
  } catch (e) {
    return json(400, { error: 'would-fail', message: `This buy would fail: ${(e as Error).message.slice(0, 160)}` });
  }
  if (gas > GAS_UNITS) return json(400, { error: 'too-heavy', message: 'This buy needs more gas than Aretia covers.' });
  try {
    const nonce = Number(BigInt(await rpc<string>(input, 'eth_getTransactionCount', [relayer.address, 'pending'])));
    const tip = BigInt(await rpc<string>(input, 'eth_maxPriorityFeePerGas', []));
    const signed = await relayer.signTransaction({ chainId: BASE_CHAIN_ID, type: 'eip1559', to: gasRouter as `0x${string}`, data, gas, nonce, maxPriorityFeePerGas: tip, maxFeePerGas: gasPrice * 2n + tip, value: 0n });
    const hash = await rpc<string>(input, 'eth_sendRawTransaction', [signed]);
    return json(200, { hash, fee: fee.toString() });
  } catch (e) {
    return json(502, { error: 'send', message: `Sending failed: ${(e as Error).message.slice(0, 160)}` });
  }
}
