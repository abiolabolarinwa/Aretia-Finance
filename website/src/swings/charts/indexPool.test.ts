import { describe, expect, it } from 'vitest';
import { AretiaPoolFinder, IndexPoolFinder, type PoolFinder } from './dexscreener.js';
import { SwingsError } from '../core/types.js';

const COIN_ADDRESS = '0x491ca105b0da76bcec5291858dd4001694847777';
const POOL = '0x5bd91caf3b6085b647064b764bae9216e82878e3';
const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';

const indexAnswer = (markets: unknown[]): typeof fetch =>
  (async () => new Response(JSON.stringify({ data: { token: { address: COIN_ADDRESS }, markets } }), { status: 200 })) as unknown as typeof fetch;
const market = { address: POOL, state: 'active', base: { address: COIN_ADDRESS, symbol: 'YFY' }, quote: { address: WBNB, symbol: 'WBNB' } };
const none = (code: 'no-route' | 'provider-failed' | 'invalid'): PoolFinder => ({
  find: async () => {
    throw new SwingsError(code, code === 'no-route' ? 'No trading pool was found for this token.' : 'down');
  },
});

describe('a token page finds its pool in Aretia’s own index', () => {
  it('reads the deepest pool the index has for the token', async () => {
    const info = await new IndexPoolFinder(indexAnswer([market])).find('bnb', COIN_ADDRESS.toUpperCase().replace('0X', '0x'));
    expect(info).toMatchObject({ pool: POOL, baseSymbol: 'YFY', quoteSymbol: 'WBNB', targetIsBase: true });
  });

  it('says there is no pool when the index has none', async () => {
    await expect(new IndexPoolFinder(indexAnswer([])).find('bnb', COIN_ADDRESS)).rejects.toThrow(/No trading pool/);
    const notFound = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    await expect(new IndexPoolFinder(notFound).find('bnb', COIN_ADDRESS)).rejects.toThrow(/No trading pool/);
  });

  it('is asked when DexScreener has no pool, and its pool is used', async () => {
    const finder = new AretiaPoolFinder(none('no-route'), none('no-route'), new IndexPoolFinder(indexAnswer([market])));
    expect((await finder.find('bnb', COIN_ADDRESS)).pool).toBe(POOL);
  });

  it('keeps DexScreener’s answer when the index has nothing either, and never overrides an invalid address', async () => {
    const empty = new AretiaPoolFinder(none('no-route'), none('no-route'), new IndexPoolFinder(indexAnswer([])));
    await expect(empty.find('bnb', COIN_ADDRESS)).rejects.toThrow(/No trading pool/);
    const invalid = new AretiaPoolFinder(none('invalid'), none('invalid'), new IndexPoolFinder(indexAnswer([market])));
    await expect(invalid.find('bnb', COIN_ADDRESS)).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('the chart note for a quiet market', () => {
  it('says since when there have been no trades', async () => {
    const { metaFromBody } = await import('./tvDatafeed.js');
    const meta = metaFromBody({ source: 'aretia-index', lastTradeAt: Date.UTC(2026, 11, 18) / 1000 }, 'aretia-index');
    expect(meta.note).toMatch(/^No trades since 18 Dec: the chart shows the last ones\./);
    expect(metaFromBody({ source: 'aretia-index' }, 'aretia-index').note).not.toMatch(/No trades/);
  });
});
