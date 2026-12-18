/**
 * Private mode (Railgun), the pure parts: which networks it runs on, Aretia's 5% entry fee and what the person sees before
 * they sign. Nothing here talks to a chain or holds a key. Keys never leave the person's device: the private (0zk) wallet is
 * made in the browser from a signature of the person's own EVM wallet (see engine.ts), and Aretia's servers never see it.
 *
 * Owner 2026-12-18: Private mode sits in the top bar's More menu; moving money into it costs an extra 5%, paid to the
 * management fee wallet (the same EVM wallet GiftCard pays, giftcard/networks.ts FEE_WALLET_EVM).
 */
import { FEE_WALLET_EVM } from '../giftcard/networks.js';

/** Aretia's fee for moving money into Private mode: 5%, in basis points. */
export const PRIVATE_FEE_BPS = 500n;
/** Where the 5% goes: the management fee wallet. */
export const PRIVATE_FEE_WALLET = FEE_WALLET_EVM;
/** Railgun's own fee on a shield (and on an unshield), charged by its contracts: 0.25%. */
export const RAILGUN_SHIELD_FEE_BPS = 25n;

/**
 * The networks Private mode runs on, with Railgun's name for each and Circle's USDC (the token people move in first).
 * Railgun also runs on BNB Chain, but Circle issues no USDC there, so it waits for a second token. Base and Robinhood Chain
 * have no Railgun. Test networks (Sepolia, Amoy) are used on test builds.
 */
export interface PrivateNetwork {
  name: string;
  railgun: string;
  evmChainId: number;
  usdc: string;
  rpc: string[];
  explorerTx: string;
}
const MAINNET: Record<'ethereum' | 'polygon', PrivateNetwork> = {
  ethereum: { name: 'Ethereum', railgun: 'Ethereum', evmChainId: 1, usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], explorerTx: 'https://etherscan.io/tx/' },
  polygon: { name: 'Polygon', railgun: 'Polygon', evmChainId: 137, usdc: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', rpc: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'], explorerTx: 'https://polygonscan.com/tx/' },
};
const TESTNET: Record<'ethereum' | 'polygon', PrivateNetwork> = {
  ethereum: { name: 'Sepolia', railgun: 'Ethereum_Sepolia', evmChainId: 11155111, usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', rpc: ['https://ethereum-sepolia-rpc.publicnode.com'], explorerTx: 'https://sepolia.etherscan.io/tx/' },
  polygon: { name: 'Polygon Amoy', railgun: 'Polygon_Amoy', evmChainId: 80002, usdc: '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582', rpc: ['https://polygon-amoy-bor-rpc.publicnode.com'], explorerTx: 'https://amoy.polygonscan.com/tx/' },
};
export type PrivateChainId = keyof typeof MAINNET;
export const PRIVATE_CHAIN_IDS: PrivateChainId[] = ['polygon', 'ethereum'];
export const isPrivateChain = (c: string): c is PrivateChainId => c in MAINNET;
export const privateNetwork = (c: PrivateChainId, testnet: boolean): PrivateNetwork => (testnet ? TESTNET : MAINNET)[c];
/** USDC has 6 decimals everywhere Private mode uses it. */
export const USDC_DECIMALS = 6;

/** Is Private mode switched on for this build? Off until the owner launches it (PUBLIC_PRIVATE_MODE_ENABLED=1). */
export function privateModeEnabled(flag: string | undefined): boolean {
  return flag === '1' || flag === 'true';
}

export interface EntryBreakdown {
  /** What the person moves from their wallet, in the token's smallest unit. */
  amount: bigint;
  /** Aretia's 5%, rounded up so the fee is never short. Paid to PRIVATE_FEE_WALLET. */
  aretiaFee: bigint;
  /** What goes into the Railgun shield. */
  shielded: bigint;
  /** Railgun's 0.25% of the shielded amount, rounded up (its contracts decide the exact figure). */
  railgunFee: bigint;
  /** What lands in the person's private balance. */
  received: bigint;
}

/** Splits an amount moved into Private mode into Aretia's fee, Railgun's fee and what the person ends up with. */
export function entryBreakdown(amount: bigint, feeBps: bigint = PRIVATE_FEE_BPS, railgunBps: bigint = RAILGUN_SHIELD_FEE_BPS): EntryBreakdown {
  if (amount <= 0n) return { amount: 0n, aretiaFee: 0n, shielded: 0n, railgunFee: 0n, received: 0n };
  const ceil = (n: bigint, bps: bigint): bigint => (n * bps + 9_999n) / 10_000n;
  const aretiaFee = ceil(amount, feeBps);
  const shielded = amount - aretiaFee;
  const railgunFee = ceil(shielded, railgunBps);
  return { amount, aretiaFee, shielded, railgunFee, received: shielded - railgunFee };
}

/** The first problem with an amount to move in, in plain words, or null. */
export function checkEntry(amount: bigint, held: bigint): string | null {
  if (amount <= 0n) return 'Enter an amount to move into Private mode.';
  if (amount > held) return 'More than your wallet holds of this token.';
  if (entryBreakdown(amount).received <= 0n) return 'That amount is too small: after fees nothing would reach your private balance.';
  return null;
}

/** A Railgun private address: "0zk" then lowercase letters and digits. */
export const isZkAddress = (a: string): boolean => /^0zk1[02-9ac-hj-np-z]{100,}$/.test(a.trim());

/**
 * The message the person signs to make their private wallet. Same wallet, same message, same private wallet on any device,
 * so there is no new recovery phrase. It must never change: a new wording would make a different (empty) private wallet.
 */
export const PRIVATE_WALLET_MESSAGE =
  'Aretia Private mode\n\nSign to open your private wallet. This signature never leaves your device and costs nothing.\n\nOnly sign this on aretiafinance.com.';
