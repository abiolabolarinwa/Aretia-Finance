/**
 * Moving USDC between the person's own wallet and their Hyperliquid account, as Hyperliquid documents it
 * (https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2, read 2026-12-03).
 *
 * Deposit: native USDC sent on Arbitrum to Hyperliquid's bridge is "credited to the account that sent it in less than 1 minute".
 * "The minimum deposit amount is 5 USDC. If you send an amount less than this, it will not be credited and be lost forever." Hyperliquid
 * marks this bridge as the legacy one (CCTP is its preferred route); it is still documented as crediting deposits, with no end date.
 * CCTP's exact HyperCore recipient format was not published where it could be read, so it is not used yet.
 *
 * Withdraw: a `withdraw3` action signed by the person's own wallet on Hyperliquid (no Arbitrum transaction); the funds arrive at the
 * destination on Arbitrum in a few minutes, less Hyperliquid's $1 fee. Nothing here holds or moves funds by itself: every step is a
 * transaction or signature the person approves in their wallet.
 */
export interface BridgeNet {
  name: string;
  chainId: number;
  chainHex: `0x${string}`;
  usdc: `0x${string}`;
  bridge: `0x${string}`;
  rpc: string;
  explorer: string;
}

export const BRIDGE: Readonly<Record<'mainnet' | 'testnet', BridgeNet>> = {
  mainnet: {
    name: 'Arbitrum One',
    chainId: 42161,
    chainHex: '0xa4b1',
    usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    bridge: '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7',
    rpc: 'https://arbitrum-one-rpc.publicnode.com',
    explorer: 'https://arbiscan.io/tx/',
  },
  // The testnet pair is the one Hyperliquid's page gives for testnet (its permit domain names chain 421614, Arbitrum Sepolia).
  testnet: {
    name: 'Arbitrum Sepolia',
    chainId: 421614,
    chainHex: '0x66eee',
    usdc: '0x1baAbB04529D43a73232B713C0FE471f7c7334d5',
    bridge: '0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89',
    rpc: 'https://arbitrum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.arbiscan.io/tx/',
  },
};

/** Below this a deposit is lost, so the app never sends less. */
export const MIN_DEPOSIT_USDC = 5;
/** Hyperliquid's withdrawal fee, as documented ("$1 fee for withdrawing"). */
export const WITHDRAW_FEE_USDC = 1;
const DECIMALS = 6;

/** A typed USDC amount ("12.5", "1,000") in its 6-decimal units, or null when it is not a positive amount with at most 6 decimals. Pure. */
export function toUnits(typed: string): bigint | null {
  const s = typed.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return null;
  const [int, dec = ''] = s.split('.');
  const units = BigInt(int!) * 10n ** BigInt(DECIMALS) + BigInt((dec + '000000').slice(0, DECIMALS));
  return units > 0n ? units : null;
}

/** 6-decimal units as a plain amount ("12.5"). Pure. */
export function fromUnits(units: bigint): string {
  const whole = units / 10n ** BigInt(DECIMALS);
  const frac = (units % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

const word = (hex: string): string => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

/** The ERC-20 `transfer(to, amount)` call data. Pure. */
export function transferData(to: string, units: bigint): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('Invalid address.');
  return `0xa9059cbb${word(to)}${word(units.toString(16))}`;
}

/** The ERC-20 `balanceOf(owner)` call data. Pure. */
export function balanceOfData(owner: string): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new Error('Invalid address.');
  return `0x70a08231${word(owner)}`;
}

/** Why a deposit cannot go ahead, in plain words, or null when it can. Pure. */
export function depositProblem(units: bigint | null, walletUnits: bigint | null): string | null {
  if (units === null) return 'Enter an amount of USDC.';
  if (units < BigInt(MIN_DEPOSIT_USDC) * 10n ** BigInt(DECIMALS)) return `The smallest deposit is ${MIN_DEPOSIT_USDC} USDC: less is not credited, and it would be lost.`;
  if (walletUnits !== null && units > walletUnits) return 'That is more USDC than this wallet holds.';
  return null;
}

/** Why a withdrawal cannot go ahead, or null when it can. `available` is the account's withdrawable USDC. Pure. */
export function withdrawProblem(units: bigint | null, available: number | null, free = false): string | null {
  if (units === null) return 'Enter an amount of USDC.';
  // Free withdrawals through Relay (owner 2026-12-19) only need a sensible minimum.
  if (free && units < 10n ** BigInt(DECIMALS)) return 'Withdraw at least $1.';
  if (!free && units <= BigInt(WITHDRAW_FEE_USDC) * 10n ** BigInt(DECIMALS)) return `Withdraw more than the $${WITHDRAW_FEE_USDC} withdrawal fee.`;
  if (available !== null && Number(fromUnits(units)) > available + 1e-9) return 'That is more than your perps account can withdraw right now.';
  return null;
}

/** USDC held by `owner` on the bridge's network, read from a public node (no wallet needed). Null when it cannot be read. */
export async function walletUsdc(net: BridgeNet, owner: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<bigint | null> {
  try {
    const res = await fetchImpl(net.rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: net.usdc, data: balanceOfData(owner) }, 'latest'] }),
    });
    const j = (await res.json()) as { result?: string };
    return typeof j.result === 'string' && /^0x[0-9a-fA-F]*$/.test(j.result) ? BigInt(j.result === '0x' ? 0 : j.result) : null;
  } catch {
    return null;
  }
}
