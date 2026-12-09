/**
 * Best-effort user records to /api/record (api/_records.ts): which wallet is in use (with the sign-in email, which the server only
 * keeps when Privy confirms it owns that wallet) and each transaction. Fire-and-forget; never blocks or breaks anything.
 */
const sent = new Set<string>();

function post(body: Record<string, unknown>): void {
  try {
    void fetch('/api/record', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
  } catch {
    // ignore
  }
}

export function recordWallet(address: string | null | undefined, network: 'evm' | 'solana', email?: string | null): void {
  if (!address) return;
  const key = `seen:${network}:${address}:${email ?? ''}`;
  if (sent.has(key)) return;
  sent.add(key);
  post({ op: 'seen', address, network, email: email ?? undefined });
}

export function recordActivity(a: { address: string; network: 'evm' | 'solana'; chain: string; kind: string; tx: string; tokenIn?: string; tokenOut?: string; amountIn?: string; amountOut?: string }): void {
  const key = `tx:${a.chain}:${a.tx}`;
  if (sent.has(key)) return;
  sent.add(key);
  post({ op: 'activity', ...a });
}
