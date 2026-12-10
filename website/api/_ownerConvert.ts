/**
 * POST /api/owner-convert: the owner page's "Convert" button. Prepares a swap of revenue at an Aretia fee wallet into USDC or
 * USDT with Aretia's own router (the same answer as /api/swings-quote, which stays off for the public). It only ever prepares an
 * unsigned transaction for one of the two fee wallets: the owner signs it in their own wallet (Phantom or MetaMask). The server
 * holds no key and sends nothing. 404 for anyone who is not signed in with a wallet in ADMIN_WALLETS.
 */
import { authenticateAdmin, EVM_FEE_ADDRESS, SOLANA_FEE_WALLET, type AdminInput } from './_adminStats.js';
import { handleQuote, type QuoteEnv } from './_swingsQuote.js';

export const FEE_WALLETS: readonly string[] = [SOLANA_FEE_WALLET, EVM_FEE_ADDRESS.toLowerCase()];

export async function handleOwnerConvert(input: AdminInput): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const headers = { 'cache-control': 'no-store', 'content-type': 'application/json' };
  const nope = { status: 404, body: JSON.stringify({ error: 'not-found' }), headers };
  if (!(await authenticateAdmin(input))) return nope;
  const b = (input.body ?? {}) as Record<string, unknown>;
  const str = (k: string): string | undefined => (typeof b[k] === 'string' ? (b[k] as string) : undefined);
  const taker = str('taker') ?? '';
  if (!FEE_WALLETS.includes(taker.startsWith('0x') ? taker.toLowerCase() : taker)) {
    return { status: 400, body: JSON.stringify({ error: 'invalid', message: 'Only the Aretia fee wallets can be converted from here.' }), headers };
  }
  const out = await handleQuote({
    method: 'GET',
    query: { chain: str('chain'), from: str('from'), to: str('to'), amount: str('amount'), taker, slippageBps: str('slippageBps') ?? '100', prepare: '1', integrator: 'owner' },
    ip: input.ip,
    env: { ...(input.env as QuoteEnv), SWINGS_PUBLIC_API: 'on' },
    fetchImpl: input.fetchImpl,
    now: input.now,
  });
  return { status: out.status, body: out.body, headers };
}
