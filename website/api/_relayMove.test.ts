import { describe, expect, it } from 'vitest';
import { handleRelayMove, RELAY_DESTINATION, RELAY_SOURCES } from './_relayMove';

const ME = '0x' + '1'.repeat(40);
const run = (body: unknown, env: Record<string, string> = { RELAY_API_KEY: 'k' }, fetchImpl: typeof fetch = async () => new Response('{"ok":1}')) =>
  handleRelayMove({ method: 'POST', origin: 'https://aretiafinance.org', ip: '1.1.1.1', contentType: 'application/json', body: JSON.stringify(body), env: { ...env, ALLOWED_ORIGINS: 'https://aretiafinance.org' } as never, fetchImpl, now: Date.now() });

describe('relay-move', () => {
  it('is off without a key', async () => {
    expect((await run({ originChainId: 56, amount: '1', user: ME }, {})).status).toBe(503);
  });

  it('fixes everything but the network, amount and wallet', async () => {
    let sent: Record<string, unknown> = {};
    const out = await run({ originChainId: 56, amount: '1000', user: ME, recipient: '0x' + '9'.repeat(40), destinationCurrency: 'evil' }, undefined, async (_u, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response('{}');
    });
    expect(out.status).toBe(200);
    expect(sent).toMatchObject({ user: ME, recipient: ME, originChainId: 56, originCurrency: RELAY_SOURCES[56], destinationChainId: RELAY_DESTINATION.chainId, destinationCurrency: RELAY_DESTINATION.currency, tradeType: 'EXACT_INPUT', amount: '1000' });
  });

  it('refuses other networks and bad input', async () => {
    expect((await run({ originChainId: 10, amount: '1', user: ME })).status).toBe(400);
    expect((await run({ originChainId: 56, amount: '-1', user: ME })).status).toBe(400);
    expect((await run({ action: 'status', requestId: 'x' })).status).toBe(400);
  });
});
