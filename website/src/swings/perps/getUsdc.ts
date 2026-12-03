/**
 * "Get USDC" inside the perps Funds sheet: swap ETH or USDT the wallet already holds on the deposit network into USDC, through 0x
 * (Aretia's /api/swings-0x, which holds the key). Pure: builds the quote request and checks what 0x returns. The sheet sends it.
 *
 * Everything 0x returns is checked with the same rules the Swap page uses (src/swings/providers/evm0x.ts): the transaction goes to
 * 0x's AllowanceHolder, only the token being sold may be pulled and no more than entered, USDC is paid to this wallet with a
 * minimum, and any approval is for AllowanceHolder for exactly the amount. The Settler it calls is confirmed on the network by
 * the sheet (settlerCheckCalls). No Aretia fee is taken on this swap.
 */
import { EVM_NATIVE_ADDRESS, type SwapRequest } from '../core/types.js';
import { parseZeroXQuote, verifyZeroXSettlement, ZEROX_ALLOWANCE_HOLDER, ZEROX_SETTLER_REGISTRY, ZEROX_SETTLER_TAKER_SUBMITTED_FEATURE } from '../providers/evm0x.js';

export interface SwapSource {
  symbol: 'ETH' | 'USDT';
  address: string;
  decimals: number;
}

/** What can be swapped into USDC on the deposit network (Arbitrum One, chain 42161). USDT is USD₮0, Tether's token there. */
export const GET_USDC_SOURCES: readonly SwapSource[] = [
  { symbol: 'ETH', address: EVM_NATIVE_ADDRESS, decimals: 18 },
  { symbol: 'USDT', address: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9', decimals: 6 },
];
export const GET_USDC_CHAIN_ID = 42161;
/** ETH kept back on Max so the swap and the deposit after it can pay their network fees. */
export const ETH_GAS_RESERVE = 400_000_000_000_000n; // 0.0004 ETH
export const GET_USDC_SLIPPAGE_BPS = 50;

export function parseAmount(typed: string, decimals: number): bigint | null {
  const s = typed.replace(/,/g, '').trim();
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${decimals}}))?$`).exec(s);
  if (!m) return null;
  const units = BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

export function formatAmount(units: bigint, decimals: number, maxDp = 6): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, '0').slice(0, maxDp).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** The most that may be sold: all of a token, or the ETH balance less a little for fees. */
export function maxSellable(source: SwapSource, balance: bigint): bigint {
  if (source.address !== EVM_NATIVE_ADDRESS) return balance;
  return balance > ETH_GAS_RESERVE ? balance - ETH_GAS_RESERVE : 0n;
}

/** Why this amount cannot be swapped, or null. */
export function swapProblem(amount: bigint | null, balance: bigint | null, source: SwapSource): string | null {
  if (amount === null) return `Enter an amount of ${source.symbol}.`;
  if (balance !== null && amount > maxSellable(source, balance)) return source.address === EVM_NATIVE_ADDRESS ? 'That leaves too little ETH for network fees.' : `That is more ${source.symbol} than this wallet holds.`;
  return null;
}

export function quoteBody(source: SwapSource, usdc: string, amount: bigint, account: string): Record<string, unknown> {
  return { chainId: GET_USDC_CHAIN_ID, sellToken: source.address, buyToken: usdc.toLowerCase(), sellAmount: amount.toString(), taker: account, slippageBps: GET_USDC_SLIPPAGE_BPS };
}

export interface CheckedSwap {
  /** USDC expected and the guaranteed minimum, in USDC units (6 decimals). */
  expectedOut: bigint;
  minOut: bigint;
  /** The Settler the swap calls, to confirm against 0x's registry before sending. */
  settler: string;
  /** Approve AllowanceHolder first (tokens only), for exactly the amount. */
  approval: { to: string; data: string } | null;
  swap: { to: string; data: string; value: string };
}

const hex = (n: bigint): string => '0x' + n.toString(16);

/** Checks 0x's answer against what was asked. Throws with a plain reason on anything unexpected. */
export function checkSwap(json: unknown, source: SwapSource, usdc: string, amount: bigint, account: string): CheckedSwap {
  const raw = parseZeroXQuote(json);
  if (raw.tx.to.toLowerCase() !== ZEROX_ALLOWANCE_HOLDER.toLowerCase()) throw new Error('The swap targets a contract Aretia does not recognise. It was blocked.');
  // verifyZeroXSettlement reads only these fields of the request.
  const request = { from: { address: source.address }, to: { address: usdc.toLowerCase() }, account: { address: account.toLowerCase() } } as unknown as SwapRequest;
  const { exec, settle } = verifyZeroXSettlement(raw.tx, request, amount);
  if (settle.minAmountOut !== BigInt(raw.minBuyAmount)) throw new Error('The swap quote was inconsistent. Try again.');
  const native = source.address === EVM_NATIVE_ADDRESS;
  const value = BigInt(raw.tx.value);
  if (native ? value !== amount : value !== 0n) throw new Error('The swap would move a different amount of ETH than you entered. It was blocked.');
  let approval: CheckedSwap['approval'] = null;
  if (!native && raw.allowance) {
    if (raw.allowance.spender.toLowerCase() !== ZEROX_ALLOWANCE_HOLDER.toLowerCase()) throw new Error('The swap asks to approve a contract Aretia does not recognise. It was blocked.');
    if (BigInt(raw.allowance.actual) < amount) approval = { to: source.address, data: '0x095ea7b3' + ZEROX_ALLOWANCE_HOLDER.slice(2).toLowerCase().padStart(64, '0') + amount.toString(16).padStart(64, '0') };
  }
  if (raw.balanceShort) throw new Error(`This wallet does not hold enough ${source.symbol}.`);
  return { expectedOut: BigInt(raw.buyAmount), minOut: settle.minAmountOut, settler: exec.target, approval, swap: { to: raw.tx.to, data: raw.tx.data, value: hex(value) } };
}

/** The two registry reads (current, then previous taker-submitted Settler); the Settler is genuine when either returns it. */
export function settlerCheckCalls(): { to: string; data: string }[] {
  const feature = ZEROX_SETTLER_TAKER_SUBMITTED_FEATURE.toString(16).padStart(64, '0');
  return ['0x6352211e', '0xe2603dc2'].map((sel) => ({ to: ZEROX_SETTLER_REGISTRY, data: sel + feature }));
}

export function registryNames(result: string | null, settler: string): boolean {
  return typeof result === 'string' && /^0x0{24}[0-9a-fA-F]{40}$/.test(result) && '0x' + result.slice(26).toLowerCase() === settler.toLowerCase();
}
