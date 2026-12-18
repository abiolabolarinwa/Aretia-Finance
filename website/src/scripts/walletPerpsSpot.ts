/**
 * Instant, free moves between the Hyperliquid perps balance and the Hyperliquid spot balance (Hyperliquid's usdClassTransfer).
 * Both balances live on Hyperliquid, so nothing crosses a network: no bridge, no gas, no fee, one signature, done in a second.
 * Money in the Hyperliquid spot balance trades Hyperliquid's own spot tokens; taking it to the wallet is still a withdrawal.
 */
import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid';
import { eip1193Signer } from './walletPerpsTrade';

type Eip1193 = Parameters<typeof eip1193Signer>[0];

/** What can move each way right now: perps' withdrawable USDC, and spot USDC not held by open orders. */
export async function hlBalances(account: string, testnet: boolean, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<{ perps: number; spot: number }> {
  const url = testnet ? 'https://api.hyperliquid-testnet.xyz/info' : 'https://api.hyperliquid.xyz/info';
  const ask = (type: string): Promise<unknown> => fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, user: account }) }).then((r) => r.json());
  const [p, s] = (await Promise.all([ask('clearinghouseState'), ask('spotClearinghouseState')])) as [{ withdrawable?: string }, { balances?: { coin?: string; total?: string; hold?: string }[] }];
  const usdc = (s.balances ?? []).find((b) => b.coin === 'USDC');
  return { perps: Number(p.withdrawable ?? 0) || 0, spot: Math.max(0, Number(usdc?.total ?? 0) - Number(usdc?.hold ?? 0)) || 0 };
}

/** The amount to send: everything, cut to cents so it never asks for more than is there. Pure. */
export const allOf = (v: number): string | null => {
  const c = Math.floor(v * 100) / 100;
  return c >= 0.01 ? c.toFixed(2) : null;
};

/** Moves everything one way and says what happened in words. */
export async function instantMove(o: { account: string; provider: Eip1193; testnet: boolean; toPerp: boolean; amount?: string }): Promise<string> {
  const b = await hlBalances(o.account, o.testnet);
  const free = o.toPerp ? b.spot : b.perps;
  const amount = o.amount !== undefined && Number(o.amount) > 0 && Number(o.amount) <= free + 1e-9 ? o.amount : o.amount !== undefined ? null : allOf(free);
  if (!amount) return o.toPerp ? 'No USDC in your Hyperliquid spot balance to move.' : 'No free USDC in perps to move (money held by open positions stays).';
  const client = new ExchangeClient({ transport: new HttpTransport({ isTestnet: o.testnet }), wallet: eip1193Signer(o.provider, o.account) });
  await client.usdClassTransfer({ amount, toPerp: o.toPerp });
  return `Moved ${amount} USDC to ${o.toPerp ? 'Perps' : 'Hyperliquid Spot'}. Instant, no fee.`;
}
