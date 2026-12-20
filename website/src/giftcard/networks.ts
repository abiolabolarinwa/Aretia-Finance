/**
 * The eight GiftCard networks: chain ids, Circle's native USDC, explorers and how many blocks make a result safe to show.
 * Only native, issuer-issued USDC is listed (never bridged USDC.e). A network is usable only when the server has a deployed contract
 * for it (GIFTCARD_CONTRACT_<KEY>), and BNB Chain is never usable (Circle issues no USDC there). Check every address against
 * https://developers.circle.com/stablecoins/usdc-contract-addresses before deploying.
 */
export type GiftNetworkKey = 'arc' | 'solana' | 'ethereum' | 'base' | 'bnb' | 'polygon' | 'arbitrum' | 'optimism' | 'avalanche';
export type Family = 'evm' | 'solana';

export interface GiftNetwork {
  key: GiftNetworkKey;
  name: string;
  family: Family;
  chainId: number | null;
  usdc: string | null;
  explorerTx: string;
  explorerAddress: string;
  /** Blocks (EVM) after which a result is shown as final. Solana uses the "finalized" commitment. */
  confirmations: number;
  rpc: string[];
  /** Never enabled, whatever is configured, with the reason. */
  blocked?: string;
  /** For a network wallets may not know yet: what wallet_addEthereumChain needs. */
  addParams?: { chainName: string; nativeCurrency: { name: string; symbol: string; decimals: number }; rpcUrls: string[]; blockExplorerUrls: string[] };
}

/** Circle's Arc: USDC is the gas token (18 decimals natively; the ERC-20 at 0x3600... has 6). */
const arcAdd = (name: string, rpc: string, explorer: string) => ({ chainName: name, nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: [rpc], blockExplorerUrls: [explorer] });

const MAINNET: GiftNetwork[] = [
  { key: 'arc', name: 'Arc', family: 'evm', chainId: 5042, usdc: '0x3600000000000000000000000000000000000000', explorerTx: 'https://explorer.arc.io/tx/', explorerAddress: 'https://explorer.arc.io/address/', confirmations: 1, rpc: ['https://rpc.mainnet.arc.io'], addParams: arcAdd('Arc', 'https://rpc.mainnet.arc.io', 'https://explorer.arc.io') },
  { key: 'solana', name: 'Solana', family: 'solana', chainId: null, usdc: 'EPjFWdd5AufqSSxqm1ZhUCdNJGkZE9v5MGQmHQqRRPKH', explorerTx: 'https://solscan.io/tx/', explorerAddress: 'https://solscan.io/account/', confirmations: 0, rpc: ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'] },
  { key: 'ethereum', name: 'Ethereum', family: 'evm', chainId: 1, usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', explorerTx: 'https://etherscan.io/tx/', explorerAddress: 'https://etherscan.io/address/', confirmations: 3, rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'] },
  { key: 'base', name: 'Base', family: 'evm', chainId: 8453, usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', explorerTx: 'https://basescan.org/tx/', explorerAddress: 'https://basescan.org/address/', confirmations: 10, rpc: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'] },
  { key: 'bnb', name: 'BNB Chain', family: 'evm', chainId: 56, usdc: null, explorerTx: 'https://bscscan.com/tx/', explorerAddress: 'https://bscscan.com/address/', confirmations: 15, rpc: ['https://bsc-rpc.publicnode.com'], blocked: 'Circle does not issue USDC on BNB Chain.' },
  { key: 'polygon', name: 'Polygon', family: 'evm', chainId: 137, usdc: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', explorerTx: 'https://polygonscan.com/tx/', explorerAddress: 'https://polygonscan.com/address/', confirmations: 64, rpc: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'] },
  { key: 'arbitrum', name: 'Arbitrum', family: 'evm', chainId: 42161, usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', explorerTx: 'https://arbiscan.io/tx/', explorerAddress: 'https://arbiscan.io/address/', confirmations: 20, rpc: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'] },
  { key: 'optimism', name: 'Optimism', family: 'evm', chainId: 10, usdc: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', explorerTx: 'https://optimistic.etherscan.io/tx/', explorerAddress: 'https://optimistic.etherscan.io/address/', confirmations: 10, rpc: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'] },
  { key: 'avalanche', name: 'Avalanche', family: 'evm', chainId: 43114, usdc: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', explorerTx: 'https://snowtrace.io/tx/', explorerAddress: 'https://snowtrace.io/address/', confirmations: 3, rpc: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'] },
];

/** Test networks (GIFTCARD_TESTNET=1): Circle's testnet USDC. */
const TESTNET: GiftNetwork[] = [
  { key: 'arc', name: 'Arc Testnet', family: 'evm', chainId: 5042002, usdc: '0x3600000000000000000000000000000000000000', explorerTx: 'https://explorer.testnet.arc.io/tx/', explorerAddress: 'https://explorer.testnet.arc.io/address/', confirmations: 1, rpc: ['https://rpc.testnet.arc.io'], addParams: arcAdd('Arc Testnet', 'https://rpc.testnet.arc.io', 'https://explorer.testnet.arc.io') },
  { key: 'solana', name: 'Solana Devnet', family: 'solana', chainId: null, usdc: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', explorerTx: 'https://solscan.io/tx/', explorerAddress: 'https://solscan.io/account/', confirmations: 0, rpc: ['https://api.devnet.solana.com'] },
  { key: 'ethereum', name: 'Sepolia', family: 'evm', chainId: 11155111, usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', explorerTx: 'https://sepolia.etherscan.io/tx/', explorerAddress: 'https://sepolia.etherscan.io/address/', confirmations: 3, rpc: ['https://ethereum-sepolia-rpc.publicnode.com'] },
  { key: 'base', name: 'Base Sepolia', family: 'evm', chainId: 84532, usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', explorerTx: 'https://sepolia.basescan.org/tx/', explorerAddress: 'https://sepolia.basescan.org/address/', confirmations: 5, rpc: ['https://base-sepolia-rpc.publicnode.com'] },
  { key: 'bnb', name: 'BNB Testnet', family: 'evm', chainId: 97, usdc: null, explorerTx: 'https://testnet.bscscan.com/tx/', explorerAddress: 'https://testnet.bscscan.com/address/', confirmations: 5, rpc: ['https://bsc-testnet-rpc.publicnode.com'], blocked: 'Circle does not issue USDC on BNB Chain.' },
  { key: 'polygon', name: 'Polygon Amoy', family: 'evm', chainId: 80002, usdc: '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582', explorerTx: 'https://amoy.polygonscan.com/tx/', explorerAddress: 'https://amoy.polygonscan.com/address/', confirmations: 10, rpc: ['https://polygon-amoy-bor-rpc.publicnode.com'] },
  { key: 'arbitrum', name: 'Arbitrum Sepolia', family: 'evm', chainId: 421614, usdc: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', explorerTx: 'https://sepolia.arbiscan.io/tx/', explorerAddress: 'https://sepolia.arbiscan.io/address/', confirmations: 5, rpc: ['https://arbitrum-sepolia-rpc.publicnode.com'] },
  { key: 'optimism', name: 'OP Sepolia', family: 'evm', chainId: 11155420, usdc: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7', explorerTx: 'https://sepolia-optimism.etherscan.io/tx/', explorerAddress: 'https://sepolia-optimism.etherscan.io/address/', confirmations: 5, rpc: ['https://optimism-sepolia-rpc.publicnode.com'] },
  { key: 'avalanche', name: 'Avalanche Fuji', family: 'evm', chainId: 43113, usdc: '0x5425890298aed601595a70AB815c96711a31Bc65', explorerTx: 'https://testnet.snowtrace.io/tx/', explorerAddress: 'https://testnet.snowtrace.io/address/', confirmations: 3, rpc: ['https://avalanche-fuji-c-chain-rpc.publicnode.com'] },
];

export const NETWORK_KEYS: GiftNetworkKey[] = ['arc', 'solana', 'ethereum', 'base', 'bnb', 'polygon', 'arbitrum', 'optimism', 'avalanche'];

export function networkTable(testnet: boolean): GiftNetwork[] {
  return testnet ? TESTNET : MAINNET;
}

/** Not offered (owner, 2026-12-10): Arbitrum, Optimism and Avalanche are left out of the page and the deploy page. */
export const HIDDEN_KEYS: GiftNetworkKey[] = ['arbitrum', 'optimism', 'avalanche'];
/** Owner, 2026-12-20: GiftCard lives on Circle's Arc only. Once Arc has a contract, every other network is left out. */
export const ONLY_NETWORK: GiftNetworkKey = 'arc';
export const isNetworkKey = (v: unknown): v is GiftNetworkKey => typeof v === 'string' && (NETWORK_KEYS as string[]).includes(v);

/** What the page is told about a network. `contract` is null when GiftCard is not deployed there, and then it cannot be chosen. */
export interface NetworkView {
  key: GiftNetworkKey;
  name: string;
  family: Family;
  chainId: number | null;
  usdc: string | null;
  contract: string | null;
  enabled: boolean;
  reason: string | null;
  explorerTx: string;
  explorerAddress: string;
  testnet: boolean;
  /** A public RPC the page may read from (receipts, balances); never a keyed one. */
  rpc: string;
  /** The largest gift allowed now, in USDC units (capUnits). */
  maxUnits: string;
  /** Set for a network wallets may not know yet (Arc), so the page can add it. */
  addParams?: GiftNetwork['addParams'];
}

export const MIN_UNITS = 1_000_000n; // 1 USDC
/** Aretia's 1% fee, added on top of a gift and paid to the management fee wallet only when the gift is accepted (the contracts fix it). */
export const FEE_DIVISOR = 100n;
export const feeOf = (units: bigint): bigint => units / FEE_DIVISOR;
/** The management fee wallets the contracts pay (contracts-evm/AretiaGiftCard.sol feeWallet, program FEE_WALLET). */
export const FEE_WALLET_EVM = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
export const FEE_WALLET_SOL = '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2';
export const MAX_UNITS = 10_000_000_000n; // 10,000 USDC: the contracts' own upper limit on test networks
/** Owner, 2026-12-20: the 100 USDC limit is lifted; mainnet gifts go up to 10,000 USDC, the contract's design limit.
 *  GIFTCARD_MAX_USDC can still lower it (for example while a contract deployed with a smaller maximum is live). */
export const MAINNET_CAP_UNITS = 10_000_000_000n;
/** The largest gift the server accepts now: GIFTCARD_MAX_USDC if set (whole USDC, never above MAX_UNITS), else 10,000. */
export function capUnits(testnet: boolean, maxUsdc?: string): bigint {
  const own = maxUsdc && /^\d{1,6}$/.test(maxUsdc) ? BigInt(maxUsdc) * 1_000_000n : null;
  const cap = own ?? (testnet ? MAX_UNITS : MAINNET_CAP_UNITS);
  return cap > MAX_UNITS ? MAX_UNITS : cap < MIN_UNITS ? MIN_UNITS : cap;
}
export const EXPIRY_DAYS = [7, 30, 60, 90] as const;
export const THEMES = ['classic', 'celebration', 'birthday', 'thank-you', 'congratulations', 'love', 'festive', 'minimal', 'silver', 'jade', 'sapphire', 'ruby', 'platinum', 'gold', 'diamond'] as const;
export type Theme = (typeof THEMES)[number];

/**
 * The card shop: fixed-value cards, each with its own design. A tier design is only ever sent at its own amount (the server refuses
 * anything else), so a Diamond card always means 10,000 USDC.
 */
export interface Tier {
  theme: Theme;
  name: string;
  usd: number;
  line: string;
}
export const TIERS: readonly Tier[] = [
  { theme: 'silver', name: 'Silver', usd: 100, line: 'A thoughtful hello' },
  { theme: 'jade', name: 'Jade', usd: 250, line: 'For the good days' },
  { theme: 'sapphire', name: 'Sapphire', usd: 500, line: 'Something to remember' },
  { theme: 'ruby', name: 'Ruby', usd: 1_000, line: 'For the big moments' },
  { theme: 'platinum', name: 'Platinum', usd: 2_500, line: 'Beyond generous' },
  { theme: 'gold', name: 'Gold', usd: 5_000, line: 'The golden card' },
  { theme: 'diamond', name: 'Diamond', usd: 10_000, line: 'The finest gift on Aretia' },
];
export const tierOf = (theme: string): Tier | undefined => TIERS.find((t) => t.theme === theme);
/** The everyday designs, which go with any amount. */
export const FREE_THEMES: Theme[] = THEMES.filter((t) => !tierOf(t));
export const MESSAGE_MAX = 280;

/** "12.5" -> 12500000n (USDC has 6 decimals). Null for anything that is not a plain positive decimal with at most 6 places. */
export function parseUsdc(text: string): bigint | null {
  const t = text.trim();
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(t);
  if (!m) return null;
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
}
/** 12500000n -> "12.50"; whole cents shown, more places only when present. */
export function formatUsdc(units: bigint | string): string {
  const u = typeof units === 'string' ? BigInt(units) : units;
  const whole = u / 1_000_000n;
  let frac = (u % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${whole.toLocaleString('en-US')}.${frac}`;
}
