/**
 * Aretia's app fees held at Relay (owner 2026-12-19). Buys of a Solana token with another network's USDC pay Aretia's 0.58% through
 * Relay (api/_relayMove.ts), which keeps it as a USDC balance until the fee wallet claims it, so it never shows at the fee wallets.
 * Read from Relay's public balance endpoint (open to any page, no key); claimed at relay.link/claim-app-fees with the fee wallet.
 */
/** The same address as ARETIA_APP_FEE.recipient in api/_relayMove.ts (a test keeps the two equal; the server file is not bundled here). */
export const RELAY_FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
export const RELAY_BALANCE_URL = `https://api.relay.link/app-fees/${RELAY_FEE_WALLET}/balances`;
export const RELAY_CLAIM_URL = 'https://relay.link/claim-app-fees';
export const RELAY_DASHBOARD_URL = 'https://dashboard.relay.link/balance';

const CHAIN_NAMES: Record<number, string> = { 1: 'Ethereum', 10: 'Optimism', 56: 'BNB Chain', 137: 'Polygon', 8453: 'Base', 42161: 'Arbitrum', 792703809: 'Solana' };

export interface RelayFeeLine { chain: string; symbol: string; amount: number; usd: number | null }
export interface RelayFees { totalUsd: number; availableUsd: number; lines: RelayFeeLine[] }

/** Relay's balance answer, read defensively: anything missing or odd becomes zero or null, never a thrown error. */
export function parseRelayFees(body: unknown): RelayFees {
  const b = (body ?? {}) as { balances?: unknown; totalBalanceUsd?: unknown; availableBalanceUsd?: unknown };
  const n = (v: unknown): number | null => {
    const x = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
    return Number.isFinite(x) ? x : null;
  };
  const lines: RelayFeeLine[] = [];
  for (const raw of Array.isArray(b.balances) ? b.balances : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as { currency?: { chainId?: number; symbol?: string }; amountFormatted?: unknown; amountUsd?: unknown };
    const chainId = n(r.currency?.chainId);
    lines.push({ chain: (chainId !== null && CHAIN_NAMES[chainId]) || `Chain ${chainId ?? '?'}`, symbol: typeof r.currency?.symbol === 'string' ? r.currency.symbol : '?', amount: n(r.amountFormatted) ?? 0, usd: n(r.amountUsd) });
  }
  const total = n(b.totalBalanceUsd) ?? lines.reduce((t, l) => t + (l.usd ?? 0), 0);
  return { totalUsd: total, availableUsd: n(b.availableBalanceUsd) ?? total, lines };
}

/** Reads the balance now. Throws a short sentence when Relay cannot be reached. */
export async function readRelayFees(fetchImpl: typeof fetch = fetch): Promise<RelayFees> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetchImpl(RELAY_BALANCE_URL, { signal: ctl.signal });
    if (!res.ok) throw new Error(`Relay answered ${res.status}.`);
    return parseRelayFees(await res.json());
  } catch (e) {
    throw new Error(e instanceof Error && /^Relay answered/.test(e.message) ? e.message : 'Relay could not be reached.', { cause: e });
  } finally {
    clearTimeout(timer);
  }
}
