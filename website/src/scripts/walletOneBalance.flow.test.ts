import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HeldRow } from '../swings/balance/payWith';
import { RELAY_SOLVER } from '../swings/perps/relayMove';
import { COIN, ensureCoin, moneyFor, PAY_SOURCES, priceBuy, type Trader } from './walletOneBalance';

/** Whole orders against a pretend Relay and pretend networks: what is asked for, what is signed, and in which order. */
const ME = '0x' + '1'.repeat(40);
const TOKEN = '0x' + '2'.repeat(40);
const id = (n: number): string => '0x' + n.toString(16).padStart(64, '0');
const usdcOf = (chainId: number): string => PAY_SOURCES.find((m) => m.chainId === chainId)!.usdc;
const usdc = (chain: string, chainId: number, value: number): HeldRow => ({ chain, address: usdcOf(chainId), symbol: 'USDC', decimals: 6, value });

function world(opts: { coin: Record<number, bigint>; refund?: boolean }) {
  const asked: Record<string, unknown>[] = [];
  const signed: { chainId: number; value: string }[] = [];
  const balance = { ...opts.coin };
  const orders = new Map<string, Record<string, unknown>>();
  let n = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body)) as { jsonrpc?: string; method?: string; action?: string; requestId: string; amount: string; coin?: string; token?: string; originChainId: number; destinationChainId: number };
    const reply = (v: unknown): Response => new Response(JSON.stringify(v));
    if (b.jsonrpc) {
      const src = PAY_SOURCES.find((m) => m.rpc === url)!;
      return reply({ result: b.method === 'eth_getBalance' ? '0x' + (balance[src.chainId] ?? 0n).toString(16) : b.method === 'eth_gasPrice' ? '0x1' : '0x0' });
    }
    if (b.action === 'permit') return reply({});
    if (b.action === 'status') {
      const o = orders.get(b.requestId)!;
      if (!opts.refund && o.token === COIN) balance[o.destinationChainId as number] = 10n ** 18n;
      return reply({ status: opts.refund ? 'refund' : 'success' });
    }
    asked.push(b);
    const requestId = id(++n);
    orders.set(requestId, b);
    const usd = Number(b.amount) / 1e6;
    const pool = b.action === 'pool';
    const dest = pool ? 42161 : b.destinationChainId;
    const coin = Number(b.coin ?? 0) / 1e6;
    const out = pool ? String(Math.floor((usd - 0.02) * 1e6)) : String(BigInt(Math.floor((usd - coin) * 0.99 * 1e6)) * 10n ** 12n);
    return reply({
      requestId,
      steps: [{ kind: 'signature', items: [{ data: { sign: { signatureKind: 'eip712', primaryType: 'ReceiveWithAuthorization', domain: { chainId: b.originChainId, verifyingContract: usdcOf(b.originChainId) }, types: { ReceiveWithAuthorization: [{ name: 'from', type: 'address' }] }, value: { from: ME, to: RELAY_SOLVER, value: b.amount } }, post: { endpoint: '/execute/permits/v2', body: { requestId } } } }] }],
      details: { recipient: ME, currencyIn: { amountUsd: String(usd) }, currencyOut: { amount: out, minimumAmount: out, amountUsd: String((usd - coin) * 0.99), currency: { chainId: dest, address: pool ? usdcOf(42161) : b.token } }, ...(coin ? { currencyGasTopup: { amountUsd: String(coin), currency: { chainId: dest, address: COIN } } } : {}) },
    });
  });
  let chain = '0x1';
  const trader: Trader = {
    evmUser: ME,
    solUser: '',
    silent: true,
    provider: {
      request: async ({ method, params }) => {
        if (method === 'eth_chainId') return chain;
        if (method === 'wallet_switchEthereumChain') return void (chain = (params![0] as { chainId: string }).chainId);
        if (method === 'eth_signTypedData_v4') {
          const t = JSON.parse(params![1] as string) as { domain: { chainId: number }; message: { value: string } };
          expect(Number(chain)).toBe(t.domain.chainId);
          signed.push({ chainId: t.domain.chainId, value: t.message.value });
          return '0x' + 'b'.repeat(130);
        }
        throw new Error(`the wallet was asked for ${method}`);
      },
    },
  };
  return { asked, signed, trader };
}
afterEach(() => vi.unstubAllGlobals());

describe('buying with one balance', () => {
  const to = { dest: 8453, token: TOKEN, symbol: 'T' };
  it('buys on a network where the wallet has only USDC and no coin: two signatures, no transaction, and leaves coin for selling', async () => {
    const w = world({ coin: {} });
    const plan = await priceBuy(w.trader, [usdc('base', 8453, 100)], 100, to);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.coinUsd).toBe(0.5);
    const wait = await plan[0]!.send(() => undefined);
    expect(await wait()).toBeNull();
    expect(w.signed.map((x) => x.chainId)).toEqual([8453, 42161]);
    // The second signature is for no more than what the first one delivers.
    expect(BigInt(w.signed[1]!.value)).toBeLessThanOrEqual(99_980_000n);
  }, 15_000);
  it('stops after a refunded first step, with nothing more signed', async () => {
    const w = world({ coin: {}, refund: true });
    const plan = await priceBuy(w.trader, [usdc('base', 8453, 100)], 100, to);
    await expect(plan[0]!.send(() => undefined)).rejects.toThrow(/back in your balance/);
    expect(w.signed).toHaveLength(1);
  }, 15_000);
  it('works on Robinhood Chain with only its dollar coin, USDG', async () => {
    const w = world({ coin: {} });
    const held = [{ ...usdc('robinhood', 4663, 50), symbol: 'USDG' }];
    const plan = await priceBuy(w.trader, held, 50, { dest: 4663, token: TOKEN, symbol: 'T' });
    expect(await (await plan[0]!.send(() => undefined))()).toBeNull();
    expect(w.signed.map((x) => x.chainId)).toEqual([4663, 42161]);
    expect(plan[0]!.coinUsd).toBe(0.5);
  }, 15_000);
  it('joins several networks into one buy, and one of them leaves the coin', async () => {
    const w = world({ coin: {} });
    const plan = await priceBuy(w.trader, [usdc('ethereum', 1, 60), usdc('polygon', 137, 40)], 100, to);
    expect(plan.map((x) => [x.name, x.usd, x.coinUsd])).toEqual([['Ethereum', 60, 0.5], ['Polygon', 40, 0]]);
  });
});

describe('selling with no coin', () => {
  const held = [usdc('polygon', 137, 20)];
  it('buys a little coin first, by signature, from USDC on another network', async () => {
    const w = world({ coin: {} });
    await ensureCoin(w.trader, 8453, moneyFor(held, 8453), () => undefined);
    expect(w.asked).toHaveLength(1);
    expect(w.asked[0]).toMatchObject({ action: 'buy-token', originChainId: 137, destinationChainId: 8453, token: COIN, amount: '500000' });
    expect(w.signed).toHaveLength(1);
  }, 15_000);
  it('uses USDC on the same network by way of Arbitrum', async () => {
    const w = world({ coin: {} });
    await ensureCoin(w.trader, 137, moneyFor(held, 137), () => undefined);
    expect(w.signed.map((x) => x.chainId)).toEqual([137, 42161]);
  }, 15_000);
  it('does nothing when there is enough, and says so plainly when there is no money to get it from', async () => {
    const w = world({ coin: { 8453: 10n ** 18n } });
    await ensureCoin(w.trader, 8453, [], () => undefined);
    expect(w.asked).toHaveLength(0);
    await expect(ensureCoin(w.trader, 1, [], () => undefined)).rejects.toThrow(/Nothing was sent/);
  });
});
