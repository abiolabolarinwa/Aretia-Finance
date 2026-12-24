/**
 * Real protocol deployments Aretia routes through directly. All lower-case. An entry is only a claim until
 * `npm run test:live` has proved on-chain that the contracts exist and answer correctly (dex/dex.live.ts);
 * that test is the evidence, and a failing test means the entry must be fixed or removed.
 *
 * Sources: each protocol's published deployment lists. Nothing here is test data or a placeholder.
 */
import type { DexEntry } from '../engine/registry.js';
import { CURVE_PROGRAM_ID_MAINNET_PLANNED } from '../../scripts/walletCurveCore.js';

export const WRAPPED_NATIVE = {
  ethereum: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  bnb: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c',
  polygon: '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270',
  base: '0x4200000000000000000000000000000000000006',
  // Robinhood Chain: the WETH that Uniswap's own V3 router and V4 position manager name as their wrapped ether (checked on-chain).
  robinhood: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
} as const;

export const EVM_V2_DEXES: readonly DexEntry[] = [
  {
    id: 'uniswap-v2-ethereum',
    name: 'Uniswap V2',
    chain: 'ethereum',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d',
    factory: '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'pancakeswap-v2-bnb',
    name: 'PancakeSwap V2',
    chain: 'bnb',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x10ed43c718714eb63d5aa57b78b54704e256024e',
    factory: '0xca143ce32fe78f1f7019d7d551a6402fc5350c73',
    feePpm: 2500,
    wrappedNative: WRAPPED_NATIVE.bnb,
    status: 'ACTIVE',
  },
  {
    id: 'quickswap-v2-polygon',
    name: 'QuickSwap V2',
    chain: 'polygon',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0xa5e0829caced8ffdd4de3c43696c57f7d7a678ff',
    factory: '0x5757371414417b8c6caad45baef941abc7d3ab32',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.polygon,
    status: 'ACTIVE',
  },
  {
    id: 'uniswap-v2-base',
    name: 'Uniswap V2',
    chain: 'base',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24',
    factory: '0x8909dc15e40173ff4699343b6eb8132c65e18ec6',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
  {
    id: 'pancakeswap-v2-ethereum',
    name: 'PancakeSwap V2',
    chain: 'ethereum',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0xeff92a263d31888d860bd50809a8d171709b7b1c',
    factory: '0x1097053fd2ea711dad45caccc45eff7548fcb362',
    feePpm: 2500,
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'pancakeswap-v2-base',
    name: 'PancakeSwap V2',
    chain: 'base',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x8cfe327cec66d1c090dd72bd0ff11d690c33a2eb',
    factory: '0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e',
    feePpm: 2500,
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
  {
    id: 'sushiswap-v2-ethereum',
    name: 'SushiSwap V2',
    chain: 'ethereum',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0xd9e1ce17f2641f24ae83637ab66a2cca9c378b9f',
    factory: '0xc0aee478e3658e2610c5f7a4a2e1777ce9e4f2ac',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'sushiswap-v2-polygon',
    name: 'SushiSwap V2',
    chain: 'polygon',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x1b02da8cb0d097eb8d57a175b88c7d8b47997506',
    factory: '0xc35dadb65012ec5796536bd9864ed8773abc74c4',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.polygon,
    status: 'ACTIVE',
  },
  {
    id: 'sushiswap-v2-base',
    name: 'SushiSwap V2',
    chain: 'base',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x6bded42c6da8fbf0d2ba55b2fa120c5e0c8d7891',
    factory: '0x71524b4f93c58fcbf659783284e38825f0622859',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
];

/**
 * Uniswap V3 (concentrated liquidity) on the chains where it is deployed and integrated. `router` is SwapRouter02,
 * `quoter` is QuoterV2. BNB Chain (PancakeSwap V3) is not integrated yet.
 */
export const EVM_V3_DEXES: readonly DexEntry[] = [
  {
    id: 'uniswap-v3-ethereum',
    name: 'Uniswap V3',
    chain: 'ethereum',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45',
    factory: '0x1f98431c8ad98523631ae4a59f267346ea31f984',
    quoter: '0x61ffe014ba17989e743c5f6cb21bf9697530b21e',
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'uniswap-v3-polygon',
    name: 'Uniswap V3',
    chain: 'polygon',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45',
    factory: '0x1f98431c8ad98523631ae4a59f267346ea31f984',
    quoter: '0x61ffe014ba17989e743c5f6cb21bf9697530b21e',
    wrappedNative: WRAPPED_NATIVE.polygon,
    status: 'ACTIVE',
  },
  {
    id: 'uniswap-v3-base',
    name: 'Uniswap V3',
    chain: 'base',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x2626664c2603336e57b271c5c0b26f421741e481',
    factory: '0x33128a8fc17869897dce68ed026d694621f6fdfd',
    quoter: '0x3d4e44eb1374240ce5f1b871ab261cd16335b76a',
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
  {
    id: 'uniswap-v3-bnb',
    name: 'Uniswap V3',
    chain: 'bnb',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0xb971ef87ede563556b2ed4b1c0b0019111dd85d2',
    factory: '0xdb1d10011ad0ff90774d0c6bb92e5c5c8b4461f7',
    quoter: '0x78d78e420da98ad378d7799be8f4af69033eb077',
    wrappedNative: WRAPPED_NATIVE.bnb,
    status: 'ACTIVE',
  },
  // Robinhood Chain (4663), Uniswap V2 (owner 2026-12-24: tokens launched there open a V2 pool). From Uniswap's V2 deployments page;
  // on-chain the router names this factory and the WETH above.
  {
    id: 'uniswap-v2-robinhood',
    name: 'Uniswap V2',
    chain: 'robinhood',
    protocol: 'uniswap-v2',
    model: 'constant-product',
    mechanism: 'evm-v2-router',
    router: '0x89e5db8b5aa49aa85ac63f691524311aeb649eba',
    factory: '0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f',
    feePpm: 3000,
    wrappedNative: WRAPPED_NATIVE.robinhood,
    status: 'ACTIVE',
  },
  // Robinhood Chain (4663), from Uniswap's V3 deployments page for the chain. On-chain, the router and the quoter both name this
  // factory, and both name the WETH above as their wrapped ether.
  {
    id: 'uniswap-v3-robinhood',
    name: 'Uniswap V3',
    chain: 'robinhood',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0xcaf681a66d020601342297493863e78c959e5cb2',
    factory: '0x1f7d7550b1b028f7571e69a784071f0205fd2efa',
    quoter: '0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7',
    wrappedNative: WRAPPED_NATIVE.robinhood,
    status: 'ACTIVE',
  },
];

/**
 * PancakeSwap V3 on BNB Chain: the same concentrated-liquidity design as Uniswap V3 with its own contracts and fee
 * tiers (0.01%, 0.05%, 0.25%, 1%). `router` is its SmartRouter, which takes the same swap calls.
 */
export const EVM_PANCAKE_V3: readonly DexEntry[] = [
  {
    id: 'pancakeswap-v3-bnb',
    name: 'PancakeSwap V3',
    chain: 'bnb',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x13f4ea83d0bd40e75c8222255bc855a974568dd4',
    factory: '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865',
    quoter: '0xb048bbc1ee6b733fffcfb9e9cef7375518e25997',
    feeTiers: [100, 500, 2500, 10_000],
    wrappedNative: WRAPPED_NATIVE.bnb,
    status: 'ACTIVE',
  },
  {
    id: 'pancakeswap-v3-ethereum',
    name: 'PancakeSwap V3',
    chain: 'ethereum',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x13f4ea83d0bd40e75c8222255bc855a974568dd4',
    factory: '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865',
    quoter: '0xb048bbc1ee6b733fffcfb9e9cef7375518e25997',
    feeTiers: [100, 500, 2500, 10_000],
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'pancakeswap-v3-base',
    name: 'PancakeSwap V3',
    chain: 'base',
    protocol: 'uniswap-v3',
    model: 'concentrated',
    mechanism: 'evm-v3-router',
    router: '0x678aa4bf4e210cf2166753e054d5b7c31cc7fa86',
    factory: '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865',
    quoter: '0xb048bbc1ee6b733fffcfb9e9cef7375518e25997',
    feeTiers: [100, 500, 2500, 10_000],
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
];

/** Aerodrome on Base: the largest venue there. Volatile and stable pools behind one router. */
export const EVM_AERODROME: readonly DexEntry[] = [
  {
    id: 'aerodrome-base',
    name: 'Aerodrome',
    chain: 'base',
    protocol: 'aerodrome',
    model: 'constant-product',
    mechanism: 'evm-aerodrome-router',
    router: '0xcf77a3ba9a5ca399b7c97c74d54e5b1beb874e43',
    factory: '0x420dd381b31aef6683db6b902084cb0ffece40da',
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
    notes: 'Priced by the router itself (exact for volatile and stable pools).',
  },
];

/**
 * Slipstream: the concentrated-liquidity pools of Aerodrome on Base, by far the busiest venue there. Pools are told apart
 * by tick spacing, so `feeTiers` lists the spacings. Every address was read back from the chain: the router's and the
 * quoter's `factory()` is this factory, and the router's `WETH9()` is the wrapped native token.
 */
export const EVM_SLIPSTREAM: readonly DexEntry[] = [
  {
    id: 'aerodrome-slipstream-base',
    name: 'Aerodrome Slipstream',
    chain: 'base',
    protocol: 'aerodrome-slipstream',
    model: 'concentrated',
    mechanism: 'evm-slipstream-router',
    router: '0xbe6d8f0d05cc4be24d5167a3ef062215be6d18a5',
    factory: '0x5e7bb104d84c7cb9b682aac2f3d509f5f406809a',
    quoter: '0x254cf9e1e6e233aa1ac962cb9b05b2cfeaae15b0',
    wrappedNative: WRAPPED_NATIVE.base,
    feeTiers: [1, 50, 100, 200, 2000],
    status: 'ACTIVE',
    notes: 'Quoted by the venue\'s own quoter. Pools are chosen by tick spacing.',
  },
];

const BALANCER_VAULT = '0xba12222222228d8ba445958a75a0704d566bf2c8';

/**
 * Balancer V2: one Vault per chain holds every pool. The Vault cannot list pools by pair, so these are curated pool
 * ids (weighted pools, chosen from Balancer's own listing by liquidity and re-checked on-chain before use). Liquidity
 * on V2 has shrunk since late 2025, so only pools that still hold meaningful value are listed.
 */
export const EVM_BALANCER: readonly DexEntry[] = [
  {
    id: 'balancer-v2-ethereum',
    name: 'Balancer V2',
    chain: 'ethereum',
    protocol: 'balancer',
    model: 'constant-product',
    mechanism: 'evm-balancer-vault',
    router: BALANCER_VAULT,
    wrappedNative: WRAPPED_NATIVE.ethereum,
    knownPools: [
      '0x5c6ee304399dbdb9c8ef030ab642b10820db8f56000200000000000000000014', // BAL / WETH
      '0xa6f548df93de924d73be7d25dc02554c6bd66db500020000000000000000000e', // WBTC / WETH
      '0x3de27efa2f1aa663ae5d458857e731c129069f29000200000000000000000588', // wstETH / AAVE
      '0x39eb558131e5ebeb9f76a6cbf6898f6e6dce5e4e0002000000000000000005c8', // QI / WETH
      '0x9232a548dd9e81bac65500b5e0d918f8ba93675c000200000000000000000423', // WETH / LIT
      '0x92762b42a06dcdddc5b7362cfb01e631c4d44b40000200000000000000000182', // GNO / COW
    ],
    status: 'ACTIVE',
  },
  {
    id: 'balancer-v2-polygon',
    name: 'Balancer V2',
    chain: 'polygon',
    protocol: 'balancer',
    model: 'constant-product',
    mechanism: 'evm-balancer-vault',
    router: BALANCER_VAULT,
    wrappedNative: WRAPPED_NATIVE.polygon,
    knownPools: [
      '0x03cd191f589d12b0582a99808cf19851e468e6b500010000000000000000000a', // WBTC / USDC / WETH
      '0x0297e37f1873d2dab4487aa67cd56b58e2f27875000100000000000000000002', // wPOL / USDC / WETH / BAL
      '0x3bd8a254163f8328efcc4f8c36da566753462433000200000000000000000dc1', // USDC / TEL
    ],
    status: 'ACTIVE',
  },
  {
    id: 'balancer-v2-base',
    name: 'Balancer V2',
    chain: 'base',
    protocol: 'balancer',
    model: 'constant-product',
    mechanism: 'evm-balancer-vault',
    router: BALANCER_VAULT,
    wrappedNative: WRAPPED_NATIVE.base,
    knownPools: [
      '0x007bb7a4bfc214df06474e39142288e99540f2b3000200000000000000000191', // WETH / IMO
      '0x5332584890d6e415a6dc910254d6430b8aab7e69000200000000000000000103', // OLAS / USDC
      '0x2da6e67c45af2aaa539294d9fa27ea50ce4e2c5f0002000000000000000001a3', // WETH / OLAS
    ],
    status: 'ACTIVE',
  },
];

/**
 * Curve standard stable pools (int128-indexed, ERC-20 coins). Each pool is its own contract. Pool addresses are
 * curated and re-checked on-chain (`coins`, a live `get_dy`) before use; a pool of another kind never routes.
 */
export const EVM_CURVE: readonly DexEntry[] = [
  {
    id: 'curve-ethereum',
    name: 'Curve',
    chain: 'ethereum',
    protocol: 'curve',
    model: 'stable',
    mechanism: 'evm-curve-pool',
    knownPools: [
      '0xbebc44782c7db0a1a60cb6fe97d0b483032ff1c7', // 3pool: DAI / USDC / USDT
      '0x4dece678ceceb27446b35c672dc7d61f30bad69e', // crvUSD / USDC
    ],
    wrappedNative: WRAPPED_NATIVE.ethereum,
    status: 'ACTIVE',
  },
  {
    id: 'curve-base',
    name: 'Curve',
    chain: 'base',
    protocol: 'curve',
    model: 'stable',
    mechanism: 'evm-curve-pool',
    knownPools: ['0xf6c5f01c7f3148891ad0e19df78743d31e390d1f'], // 4pool
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
  },
];

/** Every direct venue Aretia routes through. */
/**
 * Bonding-curve launchpads: where tokens trade from launch until their curve fills and they move to a normal DEX.
 * Four.meme (BNB Chain): `router` is its token manager, `quoter` its helper contract.
 */
export const EVM_LAUNCHPADS: readonly DexEntry[] = [
  {
    id: 'fourmeme-bnb',
    name: 'Four.meme',
    chain: 'bnb',
    protocol: 'fourmeme',
    model: 'constant-product',
    mechanism: 'evm-launchpad-curve',
    router: '0x5c952063c7fc8610ffdb798152d69f0b9550762b',
    quoter: '0xf251f83e40a78868fcfa3fa4599dad6494e46034',
    wrappedNative: WRAPPED_NATIVE.bnb,
    status: 'ACTIVE',
    notes: "BNB Chain's meme launchpad. Open curves priced in BNB only. Priced by the launchpad's own helper contract, and the floor is enforced by the contract.",
  },
  {
    id: 'flap-bnb',
    name: 'Flap',
    chain: 'bnb',
    protocol: 'flap',
    model: 'constant-product',
    mechanism: 'evm-launchpad-curve',
    router: '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0',
    wrappedNative: WRAPPED_NATIVE.bnb,
    status: 'ACTIVE',
    notes: "A bonding-curve launchpad on BNB Chain. Open curves priced in BNB only. The Portal contract quotes and swaps, and enforces the floor.",
  },
  {
    id: 'virtuals-base',
    name: 'Virtuals',
    chain: 'base',
    protocol: 'virtuals',
    model: 'constant-product',
    mechanism: 'evm-launchpad-curve',
    // Bonding V5 (what the user calls), its router (what must be approved and what prices), and its pair factory.
    router: '0x1a540088125d00dd3990f9da45ca0859af4d3b01',
    quoter: '0x02fe8ec3d9bbf7318eb54590bcc39198a8b47ded',
    factory: '0x488db0978b34c6fd901760b9024b565c1117c7c8',
    quoteAsset: '0x0b3e328455c4059eeb9e3f84b5543f74e24e7e1b',
    wrappedNative: WRAPPED_NATIVE.base,
    status: 'ACTIVE',
    notes: 'AI-agent tokens on their bonding curve, priced in VIRTUAL, so this swaps VIRTUAL for the token and back. Tokens under an anti-sniper tax are not offered.',
  },
];

const v4 = (chain: 'ethereum' | 'base' | 'polygon' | 'bnb' | 'robinhood', router: string, quoter: string, stateView: string, poolManager: string, positionManager: string): DexEntry => ({
  id: `uniswap-v4-${chain}`,
  name: 'Uniswap V4',
  chain,
  protocol: 'uniswap-v4',
  model: 'concentrated',
  mechanism: 'evm-v4-router',
  router,
  quoter,
  stateView,
  positionManager,
  factory: poolManager,
  wrappedNative: WRAPPED_NATIVE[chain],
  status: 'ACTIVE',
  notes: 'Hookless pools at the standard fee tiers, plus pools with a hooks contract found through DexScreener and verified on-chain, in one or two hops. The native coin trades directly (V4 pools hold it as address zero). Swaps go through the Universal Router and pull tokens through Permit2.',
});

/**
 * Uniswap V4, from Uniswap's published deployment list: Universal Router, V4 quoter, StateView and PoolManager per chain.
 * Hooked pools are used only when found and verified (see dex/evmV4.ts) and are always flagged to the user.
 */
export const EVM_V4: readonly DexEntry[] = [
  v4('ethereum', '0x66a9893cc07d91d95644aedd05d03f95e1dba8af', '0x52f0e24d1c21c8a0cb1e5a5dd6198556bd9e1203', '0x7ffe42c4a5deea5b0fec41c94c136cf115597227', '0x000000000004444c5dc75cb358380d2e3de08a90', '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e'),
  v4('base', '0x6ff5693b99212da76ad316178a184ab56d299b43', '0x0d5e0f971ed27fbff6c2837bf31316121532048d', '0xa3c0c9b65bad0b08107aa264b0f3db444b867a71', '0x498581ff718922c3f8e6a244956af099b2652b2b', '0x7c5f5a4bbd8fd63184577525326123b519429bdc'),
  v4('polygon', '0x1095692a6237d83c6a72f3f5efedb9a670c49223', '0xb3d5c3dfc3a7aebff71895a7191796bffc2c81b9', '0x5ea1bd7974c8a611cbab0bdcafcb1d9cc9b3ba5a', '0x67366782805870060151383f4bbff9dab53e5cd6', '0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9'),
  v4('bnb', '0x1906c1d672b88cd1b9ac7593301ca990f94eae07', '0x9f75dd27d6664c475b90e105573e550ff69437b0', '0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4', '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df', '0x7a4a5c919ae2541aed11041a1aeee68f1287f95b'),
  // Robinhood Chain (4663), from Uniswap's V4 deployments page. The page also lists a newer Universal Router 2.1.2
  // (0x204faca1764b154221e35c0d20abb3c525710498); this entry uses the one both the V3 and V4 pages name "Universal Router".
  // On-chain, the quoter, StateView, position manager and both routers all name this PoolManager.
  v4('robinhood', '0x8876789976decbfcbbbe364623c63652db8c0904', '0x8dc178efb8111bb0973dd9d722ebeff267c98f94', '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b', '0x8366a39cc670b4001a1121b8f6a443a643e40951', '0x58daec3116aae6d93017baaea7749052e8a04fa7'),
];

export const EVM_DEXES: readonly DexEntry[] = [...EVM_V2_DEXES, ...EVM_V3_DEXES, ...EVM_PANCAKE_V3, ...EVM_AERODROME, ...EVM_SLIPSTREAM, ...EVM_BALANCER, ...EVM_CURVE, ...EVM_LAUNCHPADS, ...EVM_V4];

/** Solana venues integrated directly. Raydium CPMM only so far: constant-product pools, single hop, no Token-2022. */
export const SOLANA_DEXES: readonly DexEntry[] = [
  {
    id: 'raydium-cpmm',
    name: 'Raydium CPMM',
    chain: 'solana',
    protocol: 'raydium',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
    status: 'ACTIVE',
    notes: 'Pools with creator fees and Token-2022 mints are excluded because they cannot be priced exactly yet.',
  },
  {
    id: 'orca-whirlpool',
    name: 'Orca Whirlpool',
    chain: 'solana',
    protocol: 'orca',
    model: 'concentrated',
    mechanism: 'solana-program',
    router: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
    status: 'ACTIVE',
    notes: 'Priced by simulating the swap on the program itself. Pools with Token-2022 mints are not routed.',
  },
  {
    id: 'meteora-dlmm',
    name: 'Meteora DLMM',
    chain: 'solana',
    protocol: 'meteora',
    model: 'concentrated',
    mechanism: 'solana-program',
    router: 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
    status: 'ACTIVE',
    notes: "Liquidity in price bins. Pools of the program's published presets only; priced by simulating the swap on the program itself.",
  },
  {
    id: 'pumpswap',
    name: 'PumpSwap',
    chain: 'solana',
    protocol: 'pumpswap',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
    status: 'ACTIVE',
    notes: "pump.fun's AMM. Canonical pools of graduated pump.fun tokens only. Priced by simulating the swap on the program itself.",
  },
  {
    id: 'pump-curve',
    name: 'pump.fun bonding curve',
    chain: 'solana',
    protocol: 'pump-curve',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
    status: 'ACTIVE',
    notes: 'Where pump.fun tokens trade from launch until the curve fills and the token moves to PumpSwap. SOL-priced curves that are still open. Priced by simulating the swap on the program itself.',
  },
  {
    id: 'raydium-launchlab',
    name: 'Raydium LaunchLab',
    chain: 'solana',
    protocol: 'launchlab',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj',
    status: 'ACTIVE',
    notes: 'The launchpad behind LetsBonk and others: tokens still on their bonding curve, priced in SOL or USDC. Priced by simulating the swap on the program itself.',
  },
  {
    id: 'meteora-dbc',
    name: 'Meteora Dynamic Bonding Curve',
    chain: 'solana',
    protocol: 'meteora',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',
    status: 'ACTIVE',
    notes: 'The launchpad engine behind Bags and many others: tokens still on their bonding curve. Pool addresses come from DexScreener and are verified on-chain before use. Priced by simulating the swap on the program itself.',
  },
  {
    id: 'boop',
    name: 'Boop',
    chain: 'solana',
    protocol: 'boop',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4',
    status: 'ACTIVE',
    notes: 'boop.fun tokens still on their bonding curve. The program pays and takes native SOL. Priced by simulating the swap on the program itself.',
  },
  {
    id: 'aretia-curve',
    name: 'Aretia Curve',
    chain: 'solana',
    protocol: 'aretia-curve',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: CURVE_PROGRAM_ID_MAINNET_PLANNED,
    status: 'ACTIVE',
    notes: "Tokens launched on Aretia's own Solana bonding curve, while the curve is trading. Priced by the program's own maths, then the whole swap is simulated. The curve pays its own 0.58% to Aretia, so the router adds no second fee. Used only once CURVE_PROGRAM_ID_MAINNET is set.",
  },
  {
    id: 'moonshot',
    name: 'Moonit',
    chain: 'solana',
    protocol: 'moonshot',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG',
    status: 'ACTIVE',
    notes: 'Moonit (formerly Moonshot) tokens still on their bonding curve, priced in SOL. The program pays and takes native SOL. Priced by simulating the swap on the program itself.',
  },
  {
    id: 'raydium-amm-v4',
    name: 'Raydium AMM',
    chain: 'solana',
    protocol: 'raydium-amm',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
    status: 'ACTIVE',
    notes: "Raydium's original AMM (version 4), which holds much of Solana's older liquidity. Pool addresses come from DexScreener and are verified on-chain before use. Priced by simulating the swap on the program itself.",
  },
  {
    id: 'raydium-clmm',
    name: 'Raydium CLMM',
    chain: 'solana',
    protocol: 'raydium-clmm',
    model: 'concentrated',
    mechanism: 'solana-program',
    router: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
    status: 'ACTIVE',
    notes: "Raydium's concentrated-liquidity pools. Pool addresses come from DexScreener and are verified on-chain before use. Priced by simulating the swap on the program itself; a trade too large for the ranges passed is not offered.",
  },
  {
    id: 'manifest',
    name: 'Manifest',
    chain: 'solana',
    protocol: 'manifest',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: 'MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms',
    status: 'ACTIVE',
    notes: "Manifest's on-chain order books. Market addresses come from Manifest's public market list and are verified on-chain before use. Priced by simulating the swap on the program itself.",
  },
  {
    id: 'raydium-amm-v4-book',
    name: 'Raydium AMM (order book)',
    chain: 'solana',
    protocol: 'raydium-amm',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
    status: 'ACTIVE',
    notes: "The same pools as Raydium AMM, swapped the older way through each pool's own order book. Offered beside the newer form so a pool the program refuses to swap the newer way can still be used. Priced by simulating the swap on the program itself.",
  },
  {
    id: 'meteora-damm-v2',
    name: 'Meteora DAMM v2',
    chain: 'solana',
    protocol: 'meteora',
    model: 'concentrated',
    mechanism: 'solana-program',
    router: 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',
    // No DAMM v2 pools are listed by hand any more, and other DAMM v2 pools are not discovered yet.
    knownPools: [],
    status: 'ACTIVE',
    notes: 'Quoted by simulating the swap on the program itself, so it needs the user\'s account. Only the pools listed here are used.',
  },
  {
    // Aretia's own pool program (docs/ARETIA_POOL.md section 14). DESIGN ONLY: DISABLED means registry.routable() never returns it, so no venue
    // code runs and nothing can be routed here. No mainnet program exists and it is unaudited. `router` is the DEVNET test program: when a mainnet
    // program exists it gets its own id here, and the flip to ACTIVE needs the audit, a live test and the owner's go-ahead.
    id: 'aretia-pool',
    name: 'Aretia Pool',
    chain: 'solana',
    protocol: 'aretia-pool',
    model: 'constant-product',
    mechanism: 'solana-program',
    router: '4EBVWVYhHSo2MZUKfEV32JqcJ2jEorZbRagY63H4pGmc',
    feePpm: 2500,
    status: 'DISABLED',
    notes: 'Pool is PDA ["pool", mint], quote side is wrapped SOL (v4), fee 0.25% or 1% plus an optional launch schedule in the pool account. Priced locally and exactly (walletAretiaPoolCore); adapter in swings/solana/aretiaPool.ts, disabled.',
  },
];
