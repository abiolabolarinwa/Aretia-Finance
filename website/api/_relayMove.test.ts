import { describe, expect, it } from 'vitest';
import { handleRelayMove, RELAY_PERPS, RELAY_SOURCES } from './_relayMove';

const ME = '0x' + '1'.repeat(40);
const run = (body: unknown, env: Record<string, string> = { RELAY_API_KEY: 'k' }, fetchImpl: typeof fetch = async () => new Response('{"ok":1}')) =>
  handleRelayMove({ method: 'POST', origin: 'https://aretiafinance.org', ip: '1.1.1.1', contentType: 'application/json', body: JSON.stringify(body), env: { ...env, ALLOWED_ORIGINS: 'https://aretiafinance.org' } as never, fetchImpl, now: Date.now() });

describe('relay-move', () => {
  it('is off without a key', async () => {
    expect((await run({ originChainId: 56, amount: '1', user: ME }, {})).status).toBe(503);
  });

  it('fixes everything but the network, amount and wallet; BNB Chain goes straight into the perps balance', async () => {
    let sent: Record<string, unknown> = {};
    const out = await run({ originChainId: 56, amount: '1000', user: ME, recipient: '0x' + '9'.repeat(40), destinationCurrency: 'evil' }, undefined, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}');
    });
    expect(out.status).toBe(200);
    expect(sent).toMatchObject({ user: ME, recipient: ME, originChainId: 56, originCurrency: RELAY_SOURCES[56], destinationChainId: RELAY_PERPS.chainId, destinationCurrency: RELAY_PERPS.currency, tradeType: 'EXACT_INPUT', amount: '1000' });
  });

  it('refuses other networks and bad input', async () => {
    expect((await run({ originChainId: 10, amount: '1', user: ME })).status).toBe(400);
    expect((await run({ originChainId: 56, amount: '-1', user: ME })).status).toBe(400);
    expect((await run({ action: 'status', requestId: 'x' })).status).toBe(400);
    expect((await run({ action: 'permit', signature: '0x12', body: { requestId: '0x' + 'a'.repeat(64) } })).status).toBe(400);
  });

  it('asks for the gas-free route only where USDC allows it, and passes a signature on', async () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const f = (async (u: string, init?: RequestInit) => {
      sent.push({ url: String(u), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response('{}');
    }) as typeof fetch;
    await run({ originChainId: 1, amount: '1', user: ME }, undefined, f);
    await run({ originChainId: 56, amount: '1', user: ME }, undefined, f);
    await run({ action: 'permit', signature: '0x' + 'b'.repeat(130), body: { kind: 'eip3009', requestId: '0x' + 'a'.repeat(64) } }, undefined, f);
    expect(sent[0]!.body.usePermit).toBe(true);
    expect(sent[1]!.body.usePermit).toBe(true); // BNB Chain too, by Permit2 (owner 2026-12-19)
    expect(sent[2]!.url).toContain('/execute/permits/v2?signature=0x');
  });
});

describe('solana-quote', () => {
  it('asks Relay for Solana USDC into the perps account, nothing else', async () => {
    let sent: Record<string, unknown> = {};
    const f = (async (_u: unknown, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const ok = await handleRelayMove({ method: 'POST', origin: 'https://aretiafinance.org', ip: '1.1.1.2', contentType: 'application/json', body: JSON.stringify({ action: 'solana-quote', solanaUser: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', account: ME, amount: '10000000', destinationCurrency: 'evil' }), env: { RELAY_API_KEY: 'k', ALLOWED_ORIGINS: 'https://aretiafinance.org' } as never, fetchImpl: f, now: Date.now() });
    expect(ok.status).toBe(200);
    expect(sent).toEqual({ user: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', recipient: ME, originChainId: 792703809, destinationChainId: 1337, originCurrency: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', destinationCurrency: '0x00000000000000000000000000000000', amount: '10000000', tradeType: 'EXACT_INPUT' });
  });
});

describe('buy-solana', () => {
  it('asks Relay for the token to the Solana wallet with Aretia’s 0.58%', async () => {
    let sent: Record<string, unknown> = {};
    const f = (async (_u: unknown, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}');
    }) as typeof fetch;
    const sol = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
    const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    const r = await run({ action: 'buy-solana', originChainId: 56, amount: '2', user: ME, solanaRecipient: sol, mint }, undefined, f);
    expect(r.status).toBe(200);
    expect(sent).toMatchObject({ user: ME, recipient: sol, destinationChainId: 792703809, destinationCurrency: mint, appFees: [{ recipient: '0xeb8725e16e504036c2166aa47804d88ecc4d0945', fee: '58' }] });
  });
});

describe('one balance', () => {
  const quote = async (body: Record<string, unknown>) => {
    let sent: Record<string, unknown> = {};
    const out = await run(body, undefined, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}');
    });
    return { status: out.status, sent };
  };
  it('moves USDC to the same wallet on Arbitrum by signature, with no Aretia fee', async () => {
    const { status, sent } = await quote({ action: 'pool', originChainId: 8453, amount: '25000000', user: ME, recipient: '0x' + '9'.repeat(40) });
    expect(status).toBe(200);
    expect(sent).toMatchObject({ recipient: ME, originChainId: 8453, destinationChainId: 42161, destinationCurrency: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', usePermit: true });
    expect(sent.appFees).toBeUndefined();
    expect((await quote({ action: 'pool', originChainId: 42161, amount: '1', user: ME })).status).toBe(400);
  });
  it('leaves a little of the network coin with a buy from another network, up to $5, and keeps Aretia’s fee', async () => {
    const buy = { action: 'buy-token', originChainId: 42161, destinationChainId: 8453, amount: '25000000', user: ME, recipient: ME, token: '0x' + '2'.repeat(40) };
    const { sent } = await quote({ ...buy, coin: '500000' });
    expect(sent).toMatchObject({ topupGas: true, topupGasAmount: '500000' });
    expect(sent.appFees).toBeDefined();
    expect((await quote(buy)).sent.topupGas).toBeUndefined();
    expect((await quote({ ...buy, coin: '5000001' })).status).toBe(400);
    expect((await quote({ ...buy, originChainId: 8453, coin: '500000' })).status).toBe(400);
  });
});

describe('Robinhood Chain', () => {
  const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168';
  const T = '0x' + '2'.repeat(40);
  const ask = async (body: Record<string, unknown>) => {
    let sent: Record<string, unknown> = {};
    const out = await run(body, undefined, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}');
    });
    return { status: out.status, sent };
  };
  it('buys there with USDC from elsewhere, and spends USDG elsewhere, with Aretia’s fee', async () => {
    const there = await ask({ action: 'buy-token', originChainId: 8453, destinationChainId: 4663, amount: '5000000', user: ME, recipient: ME, token: T, coin: '500000' });
    expect(there.sent).toMatchObject({ destinationChainId: 4663, topupGas: true });
    expect(there.sent.appFees).toBeDefined();
    expect((await ask({ action: 'buy-token', originChainId: 4663, destinationChainId: 137, amount: '5000000', user: ME, recipient: ME, token: T })).sent).toMatchObject({ originCurrency: USDG, usePermit: true });
    expect((await ask({ action: 'pool', originChainId: 4663, amount: '5000000', user: ME })).sent).toMatchObject({ originCurrency: USDG, destinationChainId: 42161 });
  });
  it('sells there for USDG, and stays out of moves into perps', async () => {
    expect((await ask({ action: 'sell-token', originChainId: 4663, amount: '1', user: ME, token: T })).sent).toMatchObject({ destinationCurrency: USDG, destinationChainId: 4663 });
    expect((await ask({ action: 'sell-token', originChainId: 4663, amount: '1', user: ME, token: USDG })).status).toBe(400);
    expect((await ask({ originChainId: 4663, amount: '1', user: ME })).status).toBe(400);
  });
});

describe('buy-token paid in the network coin', () => {
  it("only on the token's own network, without a permit, with Aretia's fee", async () => {
    const T = '0x' + '3'.repeat(40);
    let sent: Record<string, unknown> = {};
    const f = (async (_u: unknown, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response('{"ok":1}');
    }) as typeof fetch;
    await run({ action: 'buy-token', originChainId: 56, destinationChainId: 56, amount: '1000', user: ME, recipient: ME, token: T, pay: 'native' }, { RELAY_API_KEY: 'k' }, f);
    expect(sent).toMatchObject({ originCurrency: '0x0000000000000000000000000000000000000000' });
    expect(sent).not.toHaveProperty('usePermit');
    expect(sent.appFees).toBeDefined();
    expect((await run({ action: 'buy-token', originChainId: 1, destinationChainId: 56, amount: '1000', user: ME, recipient: ME, token: T, pay: 'native' }, { RELAY_API_KEY: 'k' }, f)).status).toBe(400);
  });
});
