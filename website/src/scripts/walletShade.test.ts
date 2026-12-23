import { describe, expect, it } from 'vitest';
import { liqAction, serverAlertsHere, shadeId, shadePath } from './walletShade';

describe('alerts in the phone notification shade', () => {
  it('gives each notification an id the phone accepts, different each time', () => {
    const a = shadeId(1_795_960_000_000, 1);
    const b = shadeId(1_795_960_000_000, 2);
    expect(a).not.toBe(b);
    for (const id of [a, b, shadeId(0, 0)]) {
      expect(id).toBeGreaterThan(0);
      expect(id).toBeLessThan(2_147_483_647);
    }
  });

  it('knows when the server already alerts this phone', () => {
    expect(serverAlertsHere('{"wallet":12}')).toBe(true);
    expect(serverAlertsHere('{}')).toBe(false);
    expect(serverAlertsHere(null)).toBe(false);
    expect(serverAlertsHere('broken')).toBe(false);
  });

  it('opens the token page when tapped, and nothing for a bad token', () => {
    const addr = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    expect(shadePath({ chain: 'solana', address: addr })).toBe(`/wallet/solana/${addr}`);
    expect(shadePath({ chain: 'solana', address: '../x' })).toBeNull();
    expect(shadePath(null)).toBeNull();
  });
});

describe('liqAction', () => {
  it('maps the liquidation buttons and a plain tap', () => {
    expect(liqAction('liq-add', { liqCoin: 'BTC' })).toEqual({ coin: 'BTC', act: 'adjust' });
    expect(liqAction('liq-close', { liqCoin: 'xyz:TSLA' })).toEqual({ coin: 'xyz:TSLA', act: 'close' });
    expect(liqAction('tap', { liqCoin: 'ETH' })).toEqual({ coin: 'ETH', act: 'open' });
  });
  it('ignores other notifications and odd coins', () => {
    expect(liqAction('tap', { url: '/wallet/solana/x' })).toBeNull();
    expect(liqAction('liq-add', { liqCoin: '<script>' })).toBeNull();
  });
});
