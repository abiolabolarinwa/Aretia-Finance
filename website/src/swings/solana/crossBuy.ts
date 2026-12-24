/**
 * The page's side of one-step buys across networks (api/_crossBuy.ts through /api/sponsor): get a built buy for an amount in dollars,
 * have the Solana wallet sign it, send it, and wait until the token has arrived. The person only ever sees "$X -> N tokens".
 */
import { crossBuyProblem } from './crossCheck.js';
import { arrivalWait } from '../../scripts/walletOneTap.js';

export interface CrossQuote {
  tx: string;
  ticket: string;
  receive: { amount: string; min?: string | null; formatted: string; symbol: string; usd: string | null };
  /** Dollars of the token network's own coin that come with it. */
  coinUsd?: number;
  seconds: number | null;
}
export const CROSS_CHAINS = ['ethereum', 'bnb', 'polygon', 'base', 'robinhood', 'arc'] as const;
export const SOLANA_STABLES: Record<string, string> = { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT' };

async function post<T>(body: unknown): Promise<T> {
  const res = await fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(j.message ?? 'Something went wrong. Nothing was spent.');
  return j;
}

let available: Promise<boolean> | null = null;
/** True when the server can pay network fees (its fee payer is set up); asked once per page. */
export function crossBuyAvailable(): Promise<boolean> {
  available ??= fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'terms' }) })
    .then((r) => r.ok)
    .catch(() => false);
  return available;
}

/** "$12.34" typed -> 6-decimal units, or null. */
export function dollarsToUnits(text: string): bigint | null {
  const m = /^\s*\$?\s*(\d{1,7})(?:\.(\d{0,6}))?\s*$/.exec(text);
  if (!m) return null;
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0');
}

export const crossQuote = (q: { user: string; recipient: string; chain: string; token: string; mint: string; units: bigint; coin?: string }): Promise<CrossQuote> =>
  post<CrossQuote>({ op: 'crossbuy-quote', ...q, units: q.units.toString() });

type SignTx = (tx: unknown) => Promise<unknown>;
/** Signs the built buy in the Solana wallet and sends it; returns Relay's request id to follow. */
export async function crossSend(quote: CrossQuote, signTransaction: SignTx, want: { user: string; mint: string; units: bigint }): Promise<string> {
  const web3 = await import('@solana/web3.js');
  const tx = web3.VersionedTransaction.deserialize(Uint8Array.from(atob(quote.tx), (c) => c.charCodeAt(0)));
  // Checked here, not taken on trust: only Aretia's fee and Relay's deposit, for no more than was typed.
  const problem = crossBuyProblem(web3, tx, want);
  if (problem) throw new Error(`This order was stopped to protect your money: ${problem}. Nothing was spent.`);
  const signed = (await signTransaction(tx)) as InstanceType<typeof web3.VersionedTransaction>;
  const wire = btoa(String.fromCharCode(...signed.serialize()));
  const out = await post<{ signature: string; requestId: string }>({ op: 'crossbuy-send', tx: wire, ticket: quote.ticket });
  return out.requestId;
}

/** Waits for the token to arrive: 'done', 'failed', or 'slow' after about three minutes. */
export async function crossWait(requestId: string): Promise<'done' | 'failed' | 'slow'> {
  const from = Date.now();
  while (Date.now() - from < 180_000) {
    await new Promise((r) => setTimeout(r, arrivalWait(Date.now() - from)));
    const s = await post<{ status: string }>({ op: 'crossbuy-status', requestId }).catch(() => ({ status: 'pending' }));
    if (s.status === 'done') return 'done';
    if (s.status === 'failed') return 'failed';
  }
  return 'slow';
}

/** "0.473727406266562924" -> "0.4737": a short amount to show. */
export function shortTokens(formatted: string): string {
  const n = Number(formatted);
  if (!Number.isFinite(n)) return formatted;
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return n.toPrecision(4);
}
