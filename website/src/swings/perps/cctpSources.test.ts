import { describe, expect, it } from 'vitest';
import { CCTP } from './cctp';
import { formatUnits, MOVE_SOURCES, parseAmount, toSix } from './cctpSources';

describe('Circle move sources', () => {
  it('are Ethereum, Base and Polygon through Circle, and BNB Chain only through Relay', () => {
    expect(MOVE_SOURCES.filter((s) => !s.relay).map((s) => [s.name, s.net.sourceDomain])).toEqual([['Ethereum', 0], ['Base', 6], ['Polygon', 7]]);
    expect(MOVE_SOURCES.filter((s) => s.relay).map((s) => [s.chainId, s.decimals])).toEqual([[56, 18]]);
  });
  it('burn to the same forwarder and TokenMessenger as the Arbitrum deposit', () => {
    for (const s of MOVE_SOURCES.filter((x) => !x.relay)) {
      expect(s.net.forwarder).toBe(CCTP.mainnet.forwarder);
      expect(s.net.tokenMessenger).toBe(CCTP.mainnet.tokenMessenger);
      expect(s.net.chainHex).toBe('0x' + s.chainId.toString(16));
      expect(s.net.usdc.toLowerCase()).toBe(s.usdc);
    }
  });
  it('reads and writes amounts', () => {
    expect(parseAmount('10.5', 6)).toBe(10_500_000n);
    expect(parseAmount('0', 6)).toBeNull();
    expect(formatUnits(10_500_000n, 6)).toBe('10.5');
    expect(toSix(1_000_000n, 6)).toBe(1_000_000n);
  });
});
