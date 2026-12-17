/**
 * "Move USDC from another network" in the perps Funds sheet: Circle CCTP straight into the perps balance from Ethereum, Base or
 * Polygon, the same burn as from Arbitrum (cctp.ts) with that network's CCTP domain. Circle's TokenMessengerV2 has the same address on
 * every one of these networks (code present at it on each, checked 2026-12-11), and the mint recipient, destination caller and hook
 * are those of the Arbitrum deposit. BNB Chain is not offered: Circle does not run there, its USDC is Binance's own token.
 */
import { CCTP, type CctpNet } from './cctp.js';

export interface MoveSource {
  chainId: number;
  name: string;
  usdc: string;
  decimals: number;
  rpc: string;
  explorer: string;
  native: string;
  /** The Circle network this source burns on (unused when `relay`). */
  net: CctpNet;
  /** Moved by Relay straight into the perps balance instead of Circle (BNB Chain: its USDC is Binance's own token). */
  relay?: boolean;
}

const base = CCTP.mainnet;
const source = (chainId: number, name: string, domain: number, usdc: `0x${string}`, rpc: string, explorer: string, native: string): MoveSource => ({
  chainId,
  name,
  usdc: usdc.toLowerCase(),
  decimals: 6,
  rpc,
  explorer,
  native,
  net: { ...base, name, chainId, chainHex: `0x${chainId.toString(16)}`, sourceDomain: domain, usdc, rpc, explorer },
});

export const MOVE_SOURCES: readonly MoveSource[] = [
  source(1, 'Ethereum', 0, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'https://ethereum-rpc.publicnode.com', 'https://etherscan.io/tx/', 'ETH'),
  source(8453, 'Base', 6, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'https://base-rpc.publicnode.com', 'https://basescan.org/tx/', 'ETH'),
  source(137, 'Polygon', 7, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 'https://polygon-bor-rpc.publicnode.com', 'https://polygonscan.com/tx/', 'POL'),
  // BNB Chain again (owner 2026-12-17), through Relay: Circle does not run there. 18-decimal USDC.
  { ...source(56, 'BNB Chain', 0, '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', 'https://bsc-dataseed.binance.org', 'https://bscscan.com/tx/', 'BNB'), decimals: 18, relay: true },
];

export function parseAmount(typed: string, decimals: number): bigint | null {
  const s = typed.replace(/,/g, '').trim();
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${Math.min(decimals, 6)}}))?$`).exec(s);
  if (!m) return null;
  const units = BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

export function formatUnits(units: bigint, decimals: number, maxDp = 2): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, '0').slice(0, maxDp).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** An amount in the source's decimals, as USDC's 6. */
export const toSix = (units: bigint, decimals: number): bigint => (decimals >= 6 ? units / 10n ** BigInt(decimals - 6) : units * 10n ** BigInt(6 - decimals));
