import { describe, expect, it } from 'vitest';
import { ARETIA_APP_FEE } from '../../api/_relayMove';
import { parseRelayFees, readRelayFees, RELAY_FEE_WALLET } from './ownerAdminRelay';

describe('fees waiting at Relay', () => {
  it('reads the wallet the server names as the fee recipient', () => {
    expect(RELAY_FEE_WALLET).toBe(ARETIA_APP_FEE.recipient);
  });
  it('reads Relay balances', () => {
    const r = parseRelayFees({ balances: [{ currency: { chainId: 8453, symbol: 'USDC' }, amountFormatted: '0.047734', amountUsd: '0.047722' }], totalBalanceUsd: 0.047721, availableBalanceUsd: 0.047721 });
    expect(r.lines).toEqual([{ chain: 'Base', symbol: 'USDC', amount: 0.047734, usd: 0.047722 }]);
    expect(r.totalUsd).toBeCloseTo(0.047721);
  });
  it('treats an odd answer as nothing waiting', () => {
    expect(parseRelayFees(null)).toEqual({ totalUsd: 0, availableUsd: 0, lines: [] });
  });
  it('says plainly when Relay answers with an error', async () => {
    await expect(readRelayFees((async () => new Response('', { status: 503 })) as typeof fetch)).rejects.toThrow('Relay answered 503.');
  });
});
