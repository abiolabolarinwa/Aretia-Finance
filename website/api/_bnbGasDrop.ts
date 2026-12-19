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
 * UNAUDITED; never tried with real money.
 */
import { privateKeyToAccount } from 'viem/accounts';
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export const BNB_USDC = '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d';
export const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
/** 0.00002 BNB: about four times what the Permit2 approval costs at today's BNB Chain gas price. */
export const DROP_WEI = 20_000_000_000_000n;
const LOW_WEI = 10_000_000_000_000n;
/** $2 of USDC (18 decimals on BNB Chain). */
const MIN_USDC = 2n * 10n ** 18n;
const DAILY_DROPS = 300;
const DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface BnbGasEnv extends ProxyEnv {
  BNB_GAS_DROP_KEY?: string;
  BSC_RPC_URL?: string;
}

const day = { at: 0, count: 0, sent: new Set<string>() };

export async function handleBnbGas(input: { method: string; origin: string | null; ip: string; body: unknown; env: BnbGasEnv; fetchImpl: typeof fetch; now: number }): Promise<{ status: number; body: string; headers: Record<string, string> }> {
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
  if (input.now - day.at > 86_400_000) Object.assign(day, { at: input.now, count: 0, sent: new Set<string>() });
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
