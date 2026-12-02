/**
 * Deposits into the perps account through Circle CCTP, as Circle documents it for HyperCore
 * (developers.circle.com/cctp/howtos/transfer-usdc-from-ethereum-to-hypercore and /references/hypercore-contract-addresses, read
 * 2026-12-03; the hook layout matches circlefin/hyperevm-circle-contracts src/messages/CctpForwarderHookData.sol).
 *
 * On Arbitrum the wallet approves USDC to Circle's TokenMessengerV2, then calls depositForBurnWithHook to domain 19 (HyperEVM) with
 * BOTH the mint recipient and the destination caller set to Circle's CctpForwarder on HyperEVM, and hook data naming the person's own
 * address and dex 0 (the perps balance). Circle's Forwarding Service then mints and deposits it into HyperCore.
 * Circle warns that a wrong mintRecipient or destinationCaller leaves funds "permanently stuck", so both are fixed here per network and
 * checked by the tests, and the recipient in the hook is always the connected wallet itself.
 * The addresses below were also checked on-chain (each holds a contract) on 2026-12-03.
 */
import { encodeFunctionData, pad } from 'viem';

export interface CctpNet {
  name: string;
  chainId: number;
  chainHex: `0x${string}`;
  /** CCTP domain of the source chain (Arbitrum is 3). */
  sourceDomain: number;
  usdc: `0x${string}`;
  tokenMessenger: `0x${string}`;
  /** Circle's CctpForwarder on HyperEVM: the mint recipient AND the destination caller. */
  forwarder: `0x${string}`;
  rpc: string;
  explorer: string;
  iris: string;
}

/** HyperEVM's CCTP domain. */
export const HYPEREVM_DOMAIN = 19;
/** Fast Transfer. */
export const FAST_FINALITY = 1000;
/** HyperCore destination dex: 0 is the perps balance (uint32 max would be spot). */
export const PERPS_DEX = 0;

export const CCTP: Readonly<Record<'mainnet' | 'testnet', CctpNet>> = {
  mainnet: {
    name: 'Arbitrum One',
    chainId: 42161,
    chainHex: '0xa4b1',
    sourceDomain: 3,
    usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    tokenMessenger: '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d',
    forwarder: '0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757',
    rpc: 'https://arbitrum-one-rpc.publicnode.com',
    explorer: 'https://arbiscan.io/tx/',
    iris: 'https://iris-api.circle.com',
  },
  testnet: {
    name: 'Arbitrum Sepolia',
    chainId: 421614,
    chainHex: '0x66eee',
    sourceDomain: 3,
    usdc: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
    tokenMessenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    forwarder: '0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2',
    rpc: 'https://arbitrum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.arbiscan.io/tx/',
    iris: 'https://iris-api-sandbox.circle.com',
  },
};

/** When the fee quote cannot be read: the most the transfer may pay in fees (the fee actually charged is what Circle quotes, lower). */
export const FALLBACK_MAX_FEE_UNITS = 500_000n; // 0.50 USDC (the quote on 2026-12-03 was 0.20)
/** The smallest deposit offered: comfortably above the fees. */
export const MIN_CCTP_DEPOSIT_UNITS = 1_000_000n; // 1 USDC

const isAddress = (a: string): a is `0x${string}` => /^0x[0-9a-fA-F]{40}$/.test(a);

/**
 * The forwarding hook: "cctp-forward" zero-padded to 24 bytes, version 0 (4 bytes), data length 24 (4 bytes), the HyperCore recipient
 * (20 bytes) and the destination dex (4 bytes, 0 = perps). 56 bytes in all. Pure.
 */
export function forwardHookData(recipient: string, dex = PERPS_DEX): `0x${string}` {
  if (!isAddress(recipient)) throw new Error('Invalid recipient address.');
  const magic = Array.from(new TextEncoder().encode('cctp-forward'), (b) => b.toString(16).padStart(2, '0')).join('').padEnd(48, '0');
  const version = '00000000';
  const length = (24).toString(16).padStart(8, '0');
  const who = recipient.slice(2).toLowerCase();
  const dexHex = (dex >>> 0).toString(16).padStart(8, '0');
  return `0x${magic}${version}${length}${who}${dexHex}`;
}

const ERC20_APPROVE = [{ type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] }] as const;
const ERC20_ALLOWANCE = [{ type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ type: 'uint256' }] }] as const;
const DEPOSIT_FOR_BURN_WITH_HOOK = [
  {
    type: 'function',
    name: 'depositForBurnWithHook',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'amount', type: 'uint256' },
      { name: 'destinationDomain', type: 'uint32' },
      { name: 'mintRecipient', type: 'bytes32' },
      { name: 'burnToken', type: 'address' },
      { name: 'destinationCaller', type: 'bytes32' },
      { name: 'maxFee', type: 'uint256' },
      { name: 'minFinalityThreshold', type: 'uint32' },
      { name: 'hookData', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

/** `approve(TokenMessengerV2, units)` on USDC. Pure. */
export function approveData(net: CctpNet, units: bigint): `0x${string}` {
  return encodeFunctionData({ abi: ERC20_APPROVE, functionName: 'approve', args: [net.tokenMessenger, units] });
}

/** `allowance(owner, TokenMessengerV2)` on USDC. Pure. */
export function allowanceData(net: CctpNet, owner: string): `0x${string}` {
  if (!isAddress(owner)) throw new Error('Invalid address.');
  return encodeFunctionData({ abi: ERC20_ALLOWANCE, functionName: 'allowance', args: [owner, net.tokenMessenger] });
}

/**
 * The burn that deposits `units` into `recipient`'s perps balance: domain 19, mint recipient and destination caller both the network's
 * CctpForwarder (left-padded to 32 bytes), Fast finality, and the forwarding hook naming `recipient`. Pure.
 */
export function depositForBurnData(net: CctpNet, recipient: string, units: bigint, maxFee: bigint): `0x${string}` {
  if (!isAddress(recipient)) throw new Error('Invalid recipient address.');
  if (units <= 0n || maxFee < 0n || maxFee >= units) throw new Error('The fee must be less than the amount.');
  const forwarder32 = pad(net.forwarder, { size: 32 });
  return encodeFunctionData({
    abi: DEPOSIT_FOR_BURN_WITH_HOOK,
    functionName: 'depositForBurnWithHook',
    args: [units, HYPEREVM_DOMAIN, forwarder32, net.usdc, forwarder32, maxFee, FAST_FINALITY, forwardHookData(recipient)],
  });
}

interface FeeRow {
  finalityThreshold?: number;
  minimumFee?: number;
  forwardFee?: { low?: number; med?: number; high?: number };
}

/** The fee cap for a Fast deposit of `units` from Circle's quote: forwarding fee (high) plus the protocol fee in basis points. Pure. */
export function maxFeeFromQuote(rows: unknown, units: bigint): bigint | null {
  if (!Array.isArray(rows)) return null;
  const fast = (rows as FeeRow[]).find((r) => r?.finalityThreshold === FAST_FINALITY);
  const forward = fast?.forwardFee?.high ?? fast?.forwardFee?.med;
  if (!fast || typeof forward !== 'number' || !Number.isFinite(forward) || forward < 0) return null;
  const bps = typeof fast.minimumFee === 'number' && fast.minimumFee > 0 ? fast.minimumFee : 0;
  // Basis points may be fractional (e.g. 1.3): scaled by 100 to stay in whole numbers, rounded up.
  const protocol = (units * BigInt(Math.ceil(bps * 100)) + 999_999n) / 1_000_000n;
  return BigInt(Math.ceil(forward)) + protocol;
}

/** The fee cap for this deposit, from Circle's live quote, or the safe fallback when the quote cannot be read. */
export async function maxFeeFor(net: CctpNet, units: bigint, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<{ maxFee: bigint; quoted: boolean }> {
  try {
    const res = await fetchImpl(`${net.iris}/v2/burn/USDC/fees/${net.sourceDomain}/${HYPEREVM_DOMAIN}?forward=true&hyperCoreDeposit=true`, { headers: { accept: 'application/json' } });
    if (res.ok) {
      const fee = maxFeeFromQuote(await res.json(), units);
      if (fee !== null) return { maxFee: fee, quoted: true };
    }
  } catch {
    // the fallback below
  }
  return { maxFee: FALLBACK_MAX_FEE_UNITS, quoted: false };
}

/** Why a CCTP deposit cannot go ahead, or null. Pure. */
export function cctpDepositProblem(units: bigint | null, walletUnits: bigint | null): string | null {
  if (units === null) return 'Enter an amount of USDC.';
  if (units < MIN_CCTP_DEPOSIT_UNITS) return 'The smallest deposit is 1 USDC.';
  if (walletUnits !== null && units > walletUnits) return 'That is more USDC than this wallet holds on Arbitrum.';
  return null;
}
