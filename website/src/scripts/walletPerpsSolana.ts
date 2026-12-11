/** Perps Funds: the connected Solana wallet and its USDC, for "Add USDC from Solana" (walletPerpsCctpSolana.ts). */
import { SOLANA_USDC } from '../swings/perps/cctpSolana.js';
import { rpcCall } from './walletSend';
import { receiveSources } from './walletReceive';

/** The connected Solana wallet's address, or null. */
export function solanaAddress(): string | null {
  return receiveSources()?.solana() ?? null;
}

/** USDC on Solana held by `owner`, in 6-decimal units; null when it cannot be read. */
export async function solanaUsdc(owner: string): Promise<bigint | null> {
  try {
    const r = await rpcCall<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>('getTokenAccountsByOwner', [owner, { mint: SOLANA_USDC }, { encoding: 'jsonParsed' }]);
    return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  } catch {
    return null;
  }
}
