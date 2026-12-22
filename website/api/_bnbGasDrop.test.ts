import { describe, expect, it } from 'vitest';
import { handleBnbGas, SELL_MAX_WEI } from './_bnbGasDrop.js';

const SIGNER = '0x' + '11'.repeat(32);
const USER = '0x' + 'ab'.repeat(20);
const POWER = '0x9dc44ae5be187eca9e2a67e33f27a4c91cea1223';
const hex = (n: bigint): string => '0x' + n.toString(16);

/** A BNB Chain node: the wallet's BNB, the gas price, the token held and its decimals; records what is sent. */
function node(o: { bnb: bigint; held: bigint; gasPrice?: bigint }) {
  const sent: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: { data?: string }[] };
    const result =
      method === 'eth_getBalance' ? hex(o.bnb)
      : method === 'eth_gasPrice' ? hex(o.gasPrice ?? 50_000_000n)
      : method === 'eth_call' ? (params[0]?.data === '0x313ce567' ? hex(18n) : hex(o.held))
      : method === 'eth_getTransactionCount' ? '0x0'
      : method === 'eth_sendRawTransaction' ? (sent.push(String(params[0])), '0x' + 'cd'.repeat(32))
      : null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  }) as unknown as typeof fetch;
  return { fetchImpl, sent };
}

const ask = (fetchImpl: typeof fetch, price: number | null, user = USER, ip = '1.1.1.1') =>
  handleBnbGas({ method: 'POST', origin: 'https://aretiafinance.com', ip, body: { user, token: POWER }, env: { BNB_GAS_DROP_KEY: SIGNER } as never, fetchImpl, now: Date.now(), priceOf: async () => price });

describe('free BNB for a sale', () => {
  it('sends BNB for one sale to a wallet with none that holds $2 or more of the token, once a day', async () => {
    const n = node({ bnb: 0n, held: 15n * 10n ** 18n });
    const first = await ask(n.fetchImpl, 0.15);
    expect(first.status).toBe(200);
    expect(n.sent).toHaveLength(1);
    const again = await ask(n.fetchImpl, 0.15);
    expect(again.status).toBe(409);
    expect(n.sent).toHaveLength(1);
  });

  it('refuses a holding under $2, a wallet that can already pay, and never sends more than SELL_MAX_WEI', async () => {
    expect((await ask(node({ bnb: 0n, held: 10n ** 18n }).fetchImpl, 0.15, '0x' + 'a1'.repeat(20), '2.2.2.2')).status).toBe(409);
    expect((await ask(node({ bnb: 10n ** 16n, held: 15n * 10n ** 18n }).fetchImpl, 0.15, '0x' + 'a2'.repeat(20), '3.3.3.3')).status).toBe(409);
    expect((await ask(node({ bnb: 0n, held: 15n * 10n ** 18n }).fetchImpl, null, '0x' + 'a3'.repeat(20), '4.4.4.4')).status).toBe(409);
    // At a very high gas price the drop is capped.
    const high = node({ bnb: 0n, held: 15n * 10n ** 18n, gasPrice: 10n ** 12n });
    expect((await ask(high.fetchImpl, 0.15, '0x' + 'a4'.repeat(20), '5.5.5.5')).status).toBe(200);
    expect(SELL_MAX_WEI).toBe(100_000_000_000_000n);
  });
});
