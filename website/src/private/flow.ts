/**
 * Moving money into Private mode: Aretia's 5% to the management fee wallet, the approval for Railgun's contract (exactly
 * the amount, never unlimited) and the Railgun shield. A wallet that can batch (EIP-5792) sends all three as one
 * all-or-nothing confirmation. Otherwise they go one at a time, fee first; if the person stops after paying the fee, the paid
 * fee is remembered on this device and the next attempt for the same amount does not charge it again.
 */
import { encodeTransfer } from '../swings/chains/evmFee.js';
import { evmApprove, evmAllowanceCall } from '../giftcard/txs.js';
import { entryBreakdown, PRIVATE_FEE_WALLET, type PrivateChainId, type PrivateNetwork } from './core';

export interface Call {
  label: string;
  to: string;
  data: string;
}

const PAID_KEY = 'aretia.private.feePaid';
type Paid = { chain: string; account: string; amount: string; at: number };

/** A fee already paid on this device for this account, network and amount in the last day, waiting for its shield. */
export function feeAlreadyPaid(store: Pick<Storage, 'getItem'>, chain: PrivateChainId, account: string, amount: bigint, now = Date.now()): boolean {
  try {
    const p = JSON.parse(store.getItem(PAID_KEY) ?? 'null') as Paid | null;
    return !!p && p.chain === chain && p.account.toLowerCase() === account.toLowerCase() && p.amount === amount.toString() && now - p.at < 86_400_000;
  } catch {
    return false;
  }
}
export function rememberFeePaid(store: Pick<Storage, 'setItem'>, chain: PrivateChainId, account: string, amount: bigint, now = Date.now()): void {
  store.setItem(PAID_KEY, JSON.stringify({ chain, account, amount: amount.toString(), at: now } satisfies Paid));
}
export function forgetFeePaid(store: Pick<Storage, 'removeItem'>): void {
  store.removeItem(PAID_KEY);
}

/** The calls that move `amount` USDC in, in order. `allowance` is what Railgun's contract may already spend. */
export function entryCalls(
  net: PrivateNetwork,
  account: string,
  railgun: string,
  amount: bigint,
  allowance: bigint,
  shield: { to: string; data: string },
  feePaid: boolean,
): Call[] {
  const b = entryBreakdown(amount);
  const calls: Call[] = [];
  if (!feePaid) calls.push({ label: 'Aretia fee (5%)', to: net.usdc, data: encodeTransfer(PRIVATE_FEE_WALLET, b.aretiaFee) });
  if (allowance < b.shielded) {
    const a = evmApprove(account, net.usdc, railgun, b.shielded, net.evmChainId);
    calls.push({ label: 'Allow Railgun to take the USDC', to: a.to, data: a.data });
  }
  calls.push({ label: 'Move into your private balance', to: shield.to, data: shield.data });
  return calls;
}

export const allowanceCall = (net: PrivateNetwork, owner: string, railgun: string) => evmAllowanceCall(net.usdc, owner, railgun);
