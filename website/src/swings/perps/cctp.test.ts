import { describe, expect, it } from 'vitest';
import { decodeFunctionData, parseAbi } from 'viem';
import { approveData, CCTP, cctpDepositProblem, depositForBurnData, FALLBACK_MAX_FEE_UNITS, forwardHookData, maxFeeFor, maxFeeFromQuote } from './cctp';

const ME = '0x00000000000000000000000000000000000000a1';
const abi = parseAbi(['function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)']);

describe('CCTP deposits into the perps balance', () => {
  it('uses the addresses Circle documents (checked on-chain 2026-12-03)', () => {
    expect(CCTP.mainnet.tokenMessenger).toBe('0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d');
    expect(CCTP.mainnet.forwarder).toBe('0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757');
    expect(CCTP.mainnet.usdc).toBe('0xaf88d065e77c8cC2239327C5EDb3A432268e5831');
    expect(CCTP.mainnet.sourceDomain).toBe(3);
  });

  it('builds the forwarding hook exactly: magic, version 0, length 24, recipient, dex 0 (perps)', () => {
    const h = forwardHookData(ME);
    expect(h.length).toBe(2 + 56 * 2);
    expect(h).toBe(
      '0x' +
        '636374702d666f7277617264' + '000000000000000000000000' + // "cctp-forward" padded to 24 bytes
        '00000000' + // version 0
        '00000018' + // 24 bytes of data
        '00000000000000000000000000000000000000a1' + // recipient
        '00000000', // dex 0 = perps
    );
    expect(() => forwardHookData('nope')).toThrow();
  });

  it('burns to domain 19 with BOTH mint recipient and destination caller set to the forwarder, and the hook naming the wallet', () => {
    const data = depositForBurnData(CCTP.mainnet, ME, 10_000_000n, 200_000n);
    const d = decodeFunctionData({ abi, data });
    const [amount, domain, mintRecipient, burnToken, destinationCaller, maxFee, finality, hook] = d.args;
    const forwarder32 = `0x000000000000000000000000${CCTP.mainnet.forwarder.slice(2).toLowerCase()}`;
    expect(amount).toBe(10_000_000n);
    expect(domain).toBe(19);
    expect(mintRecipient.toLowerCase()).toBe(forwarder32);
    expect(destinationCaller.toLowerCase()).toBe(forwarder32);
    expect(burnToken.toLowerCase()).toBe(CCTP.mainnet.usdc.toLowerCase());
    expect(maxFee).toBe(200_000n);
    expect(finality).toBe(1000);
    expect(hook).toBe(forwardHookData(ME));
    expect(() => depositForBurnData(CCTP.mainnet, ME, 100n, 200n)).toThrow(/fee must be less/);
  });

  it('approves TokenMessengerV2 for the amount', () => {
    expect(approveData(CCTP.mainnet, 5n)).toBe('0x095ea7b300000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d0000000000000000000000000000000000000000000000000000000000000005');
  });

  it('caps the fee from the live quote, or falls back safely', async () => {
    const quote = [{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { low: 200000, med: 200000, high: 200000 } }];
    expect(maxFeeFromQuote(quote, 10_000_000n)).toBe(200_000n);
    expect(maxFeeFromQuote([{ finalityThreshold: 1000, minimumFee: 1.3, forwardFee: { high: 200000 } }], 10_000_000n)).toBe(201_300n);
    expect(maxFeeFromQuote('bad', 1n)).toBeNull();
    const down = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    expect(await maxFeeFor(CCTP.mainnet, 10_000_000n, down)).toEqual({ maxFee: FALLBACK_MAX_FEE_UNITS, quoted: false });
    const ok = (async () => new Response(JSON.stringify(quote))) as unknown as typeof fetch;
    expect(await maxFeeFor(CCTP.mainnet, 10_000_000n, ok)).toEqual({ maxFee: 200_000n, quoted: true });
  });

  it('refuses deposits under 1 USDC or above the wallet balance', () => {
    expect(cctpDepositProblem(500_000n, 10_000_000n)).toMatch(/smallest deposit is 1 USDC/);
    expect(cctpDepositProblem(2_000_000n, 1_000_000n)).toMatch(/more USDC than this wallet holds/);
    expect(cctpDepositProblem(2_000_000n, 10_000_000n)).toBeNull();
  });
});
