import { describe, expect, it } from 'vitest';
import { perpsRoute } from './walletPerps';

describe('the Perps address', () => {
  it('names the list or one market', () => {
    expect(perpsRoute('#/perps')).toEqual({ coin: null });
    expect(perpsRoute('#/perps/BTC')).toEqual({ coin: 'BTC' });
    expect(perpsRoute('#/perps/../x')).toEqual({ coin: null });
  });
});
