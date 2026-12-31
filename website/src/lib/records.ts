/**
 * Best-effort user records to /api/record (api/_records.ts): which wallet is in use (with the sign-in email, which the server only
 * keeps when Privy confirms it owns that wallet) and each transaction. Fire-and-forget; never blocks or breaks anything.
 */
const sent = new Set<string>();

/** Set on this device by "Delete my saved data": otherwise the next page would save the same wallet again. */
const STOP_KEY = 'aretia:no-records';
export function stopRecords(): void {
  try {
    localStorage.setItem(STOP_KEY, '1');
  } catch {
    // no storage
  }
}
function stopped(): boolean {
  try {
    return localStorage.getItem(STOP_KEY) === '1';
  } catch {
    return false;
  }
}

function post(body: Record<string, unknown>): void {
  try {
    void fetch('/api/record', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
  } catch {
    // ignore
  }
}

export function recordWallet(address: string | null | undefined, network: 'evm' | 'solana', email?: string | null): void {
  if (!address || stopped()) return;
  const key = `seen:${network}:${address}:${email ?? ''}`;
  if (sent.has(key)) return;
  sent.add(key);
  post({ op: 'seen', address, network, email: email ?? undefined });
}

/** Activity is saved only once the chain shows it (api/_recordVerify.ts): while it is not there yet, ask again a few times. */
const RETRY_MS = [20_000, 60_000, 180_000, 600_000];
function postActivity(body: Record<string, unknown>, attempt = 0): void {
  if (stopped()) return;
  try {
    void fetch('/api/record', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive: true })
      .then((r) => {
        if (r.status === 202 && attempt < RETRY_MS.length) setTimeout(() => postActivity(body, attempt + 1), RETRY_MS[attempt]);
      })
      .catch(() => undefined);
  } catch {
    // ignore
  }
}

export function recordActivity(a: { address: string; network: 'evm' | 'solana'; chain: string; kind: string; tx: string; tokenIn?: string; tokenOut?: string; amountIn?: string; amountOut?: string }): void {
  const key = `tx:${a.chain}:${a.tx}`;
  if (sent.has(key)) return;
  sent.add(key);
  postActivity({ op: 'activity', ...a });
}
