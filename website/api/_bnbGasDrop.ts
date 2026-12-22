/**
 * /api/bnb-gas: free moves from BNB Chain into perps (owner 2026-12-19). Binance's USDC has no signed transfers, so Relay moves it
 * with Permit2: a one-time approval transaction, then a signature on every move. A wallet with no BNB cannot send that approval, so
 * Aretia's BNB hot wallet sends it a tiny amount of BNB (DROP_WEI, a cent or two) for it, once.
 *
 *   POST { user } -> { hash } of the BNB sent, or an error.
 *
 * Off unless BNB_GAS_DROP_KEY (the hot wallet's private key, 0x hex) is set. Optional: BSC_RPC_URL.
 * Sent only when, read from the chain: the wallet holds under LOW_WEI of BNB, holds at least MIN_USDC of USDC on BNB Chain, and has not
 * yet approved Permit2 for that USDC (once it has, it needs no more gas, so each wallet can be helped about once). Further limits:
 * the per-IP rate limit, and at most DAILY_DROPS a day for each running copy of the server. Keep the hot wallet's balance small.
 * Sells (owner 2026-12-22): POST { user, token } sends enough BNB for one sale (TRADE_GAS at today's gas price, twice over, at most
 * SELL_MAX_WEI) when the wallet cannot pay for a sale, holds at least MIN_SELL_USD of that token by Aretia's own prices, and has had no
 * sell drop today. Same daily cap and rate limit.
 * UNAUDITED; never tried with real money.
 */
import { privateKeyToAccount } from 'viem/accounts';
import { handleMarketPairs } from './_swingsMarketPairs.js';
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export const BNB_USDC = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
export const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
/** 0.00002 BNB: about four times what the Permit2 approval costs at today's BNB Chain gas price. */
export const DROP_WEI = 20_000_000_000_000n;
const LOW_WEI = 10_000_000_000_000n;
/** $2 of USDC (18 decimals on BNB Chain). */
const MIN_USDC = 2n * 10n ** 18n;
const DAILY_DROPS = 300;
/** Gas a sale takes on BNB Chain (approval and the sale); the same figure the wallet checks before a trade. */
export const TRADE_GAS = 450_000n;
/** 0.0001 BNB: the most one sell drop sends, whatever the gas price (about 6 cents). */
export const SELL_MAX_WEI = 100_000_000_000_000n;
const MIN_SELL_USD = 2;
const DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface BnbGasEnv extends ProxyEnv {
  BNB_GAS_DROP_KEY?: string;
  BSC_RPC_URL?: string;
}

const day = { at: 0, count: 0, sent: new Set<string>() };

export async function handleBnbGas(input: { method: string; origin: string | null; ip: string; body: unknown; env: BnbGasEnv; fetchImpl: typeof fetch; now: number; priceOf?: (token: string) => Promise<number | null> }): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store', 'content-type': 'application/json' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  const out = (status: number, b: unknown) => ({ status, body: JSON.stringify(b), headers });
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return out(405, { error: 'method', message: 'Use POST.' });
  if (!allowed) return out(403, { error: 'origin', message: 'This origin is not allowed.' });
  const key = input.env.BNB_GAS_DROP_KEY?.trim();
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return out(503, { error: 'not-configured', message: 'Free BNB Chain moves are not switched on yet.' });
  if (overLimit(`bnbgas:${input.ip}`, input.now)) return out(429, { error: 'rate-limit', message: 'Too many requests. Try again in a minute.' });
  const user = (input.body as { user?: unknown } | null)?.user;
  if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return out(400, { error: 'user', message: 'Invalid wallet address.' });
  const me = user.toLowerCase();
  const token = (input.body as { token?: unknown } | null)?.token;
  if (input.now - day.at > 86_400_000) Object.assign(day, { at: input.now, count: 0, sent: new Set<string>() });
  if (token !== undefined) {
    if (input.now - day.at > 86_400_000) Object.assign(day, { at: input.now, count: 0, sent: new Set<string>() });
    return sellDrop(input, key, me, token, out);
  }
  if (day.sent.has(me)) return out(409, { error: 'already', message: 'BNB for the approval was already sent to this wallet. Wait a minute for it to arrive.' });
  if (day.count >= DAILY_DROPS) return out(429, { error: 'cap', message: 'Free BNB Chain moves are paused for today. Add a little BNB to move now.' });

  const url = input.env.BSC_RPC_URL?.trim() || DEFAULT_RPC;
  const rpc = async <T>(method: string, params: unknown[]): Promise<T> => {
    const res = await input.fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
    const b = (await res.json()) as { result?: T; error?: { message?: string } };
    if (b.error || b.result === undefined) throw new Error(b.error?.message ?? 'rpc error');
    return b.result;
  };
  const word = (a: string) => a.slice(2).toLowerCase().padStart(64, '0');
  try {
    const [bal, usdc, allowance] = await Promise.all([
      rpc<string>('eth_getBalance', [me, 'latest']),
      rpc<string>('eth_call', [{ to: BNB_USDC, data: `0x70a08231${word(me)}` }, 'latest']),
      rpc<string>('eth_call', [{ to: BNB_USDC, data: `0xdd62ed3e${word(me)}${word(PERMIT2)}` }, 'latest']),
    ]);
    if (BigInt(bal) >= LOW_WEI) return out(409, { error: 'has-gas', message: 'This wallet already has BNB for the approval.' });
    if (BigInt(usdc === '0x' ? 0 : usdc) < MIN_USDC) return out(409, { error: 'no-usdc', message: 'Free moves need at least $2 of USDC on BNB Chain.' });
    if (BigInt(allowance === '0x' ? 0 : allowance) > 0n) return out(409, { error: 'approved', message: 'This wallet has already approved; moves need only a signature.' });

    const account = privateKeyToAccount(key as `0x${string}`);
    const [nonce, gasPrice] = await Promise.all([rpc<string>('eth_getTransactionCount', [account.address, 'pending']), rpc<string>('eth_gasPrice', [])]);
    const signed = await account.signTransaction({ chainId: 56, type: 'legacy', to: me as `0x${string}`, value: DROP_WEI, gas: 21_000n, gasPrice: BigInt(gasPrice), nonce: Number(BigInt(nonce)) });
    const hash = await rpc<string>('eth_sendRawTransaction', [signed]);
    day.count += 1;
    day.sent.add(me);
    return out(200, { hash });
  } catch {
    return out(502, { error: 'upstream', message: 'BNB Chain could not be reached. Try again shortly.' });
  }
}

/**
 * A sell drop: enough BNB for one sale when the wallet cannot pay for it and holds at least MIN_SELL_USD of the token it sells, priced by
 * Aretia's own index. Once a day for each wallet.
 */
async function sellDrop(
  input: { ip: string; env: BnbGasEnv; fetchImpl: typeof fetch; now: number; priceOf?: (token: string) => Promise<number | null> },
  key: string,
  me: string,
  token: unknown,
  out: (status: number, b: unknown) => { status: number; body: string; headers: Record<string, string> },
) {
  if (typeof token !== 'string' || !EVM_ADDRESS.test(token)) return out(400, { error: 'token', message: 'Invalid token address.' });
  const tk = token.toLowerCase();
  if (tk === BNB_USDC) return out(400, { error: 'token', message: 'USDC moves use the approval drop.' });
  if (day.sent.has(`sell:${me}`)) return out(409, { error: 'already', message: 'BNB for a sale was already sent to this wallet today.' });
  const url = input.env.BSC_RPC_URL?.trim() || DEFAULT_RPC;
  const rpc = async <T>(method: string, params: unknown[]): Promise<T> => {
    const res = await input.fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
    const b = (await res.json()) as { result?: T; error?: { message?: string } };
    if (b.error || b.result === undefined) throw new Error(b.error?.message ?? 'rpc error');
    return b.result;
  };
  const word = (a: string) => a.slice(2).toLowerCase().padStart(64, '0');
  try {
    const [bal, gasPrice, held, dec] = await Promise.all([
      rpc<string>('eth_getBalance', [me, 'latest']),
      rpc<string>('eth_gasPrice', []),
      rpc<string>('eth_call', [{ to: tk, data: `0x70a08231${word(me)}` }, 'latest']),
      rpc<string>('eth_call', [{ to: tk, data: '0x313ce567' }, 'latest']),
    ]);
    const price = BigInt(gasPrice);
    if (BigInt(bal) >= price * TRADE_GAS) return out(409, { error: 'has-gas', message: 'This wallet already has BNB for the sale.' });
    const units = BigInt(held === '0x' ? 0 : held);
    const decimals = Number(BigInt(dec === '0x' ? 18 : dec));
    if (units === 0n || !(decimals >= 0 && decimals <= 36)) return out(409, { error: 'no-token', message: 'This wallet does not hold that token.' });
    const usd = input.priceOf ? ((await input.priceOf(tk)) ?? NaN) : await indexPrice(input, tk);
    const worth = (Number(units) / 10 ** decimals) * usd;
    if (!(worth >= MIN_SELL_USD)) return out(409, { error: 'small', message: `Free BNB for a sale needs at least $${MIN_SELL_USD} of the token.` });
    if (day.count >= DAILY_DROPS) return out(429, { error: 'cap', message: 'Free BNB is paused for today. Add a little BNB to sell now.' });
    const want = price * TRADE_GAS * 2n - BigInt(bal);
    const value = want > SELL_MAX_WEI ? SELL_MAX_WEI : want;
    const account = privateKeyToAccount(key as `0x${string}`);
    const nonce = await rpc<string>('eth_getTransactionCount', [account.address, 'pending']);
    const signed = await account.signTransaction({ chainId: 56, type: 'legacy', to: me as `0x${string}`, value, gas: 21_000n, gasPrice: price, nonce: Number(BigInt(nonce)) });
    const hash = await rpc<string>('eth_sendRawTransaction', [signed]);
    day.count += 1;
    day.sent.add(`sell:${me}`);
    return out(200, { hash });
  } catch {
    return out(502, { error: 'upstream', message: 'BNB Chain could not be reached. Try again shortly.' });
  }
}

/** The token's dollar price from Aretia's own index (the wallet's price feed), or NaN. */
async function indexPrice(input: { ip: string; env: BnbGasEnv; fetchImpl: typeof fetch; now: number }, token: string): Promise<number> {
  const res = await handleMarketPairs({ method: 'GET', origin: null, authorization: null, ip: `bnbgas:${input.ip}`, query: { src: 'pairs', chain: 'bnb', addresses: token }, env: input.env as never, fetchImpl: input.fetchImpl, now: input.now });
  if (res.status !== 200) return NaN;
  const rows = JSON.parse(res.body) as { priceUsd?: string }[];
  return Number(rows[0]?.priceUsd ?? NaN);
}
