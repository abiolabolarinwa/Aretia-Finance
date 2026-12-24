// Builds deploy-curve.html: three deployments on a chosen network (Base, Arbitrum, Robinhood Chain), one after the other, from the owner's own wallet.
//   1. AretiaTokenFactory(feeRecipient, fee)   the token factory the curve accepts tokens from
//   2. AretiaCurve(factory, feeRecipient, router)   the bonding curve, graduating into Robinhood's Uniswap V2
//   3. AretiaCurveRescue(curve)   the permissionless rescue-graduate helper
// Bytecode comes from the committed artifacts unchanged (the same builds as on Ethereum, BNB Chain and Polygon).
import { readFileSync, writeFileSync } from 'node:fs';
const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const hex = (s) => (s.startsWith('0x') ? s : '0x' + s);
const FACTORY = hex(read('./AretiaTokenFactory.artifact.json').factory.bytecode);
const CURVE = hex(read('./AretiaCurve.artifact.json').curve.bytecode);
const RESCUE = hex(read('./AretiaCurveRescue.artifact.json').helper.bytecode);
const FEE_TO = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const FEE = '4200000000000000'; // 0.0042 ETH per token, as on Ethereum
const eth = { name: 'Ether', symbol: 'ETH', decimals: 18 };
// Uniswap V2's router is at the same address on Base and Arbitrum; checked on chain that factory() and WETH() are the exchange and wrapped coin in walletLaunchEvmCore.ts.
const NETS = [
  { name: 'Base', chainId: 8453, feeTo: FEE_TO, factoryFeeWei: FEE, router: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24', add: { chainName: 'Base', nativeCurrency: eth, rpcUrls: ['https://base-rpc.publicnode.com', 'https://base.llamarpc.com'], blockExplorerUrls: ['https://basescan.org'] } },
  { name: 'Arbitrum', chainId: 42161, feeTo: FEE_TO, factoryFeeWei: FEE, router: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24', add: { chainName: 'Arbitrum One', nativeCurrency: eth, rpcUrls: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'], blockExplorerUrls: ['https://arbiscan.io'] } },
  { name: 'Robinhood Chain', chainId: 4663, feeTo: FEE_TO, factoryFeeWei: FEE, router: '0x89e5db8b5aa49aa85ac63f691524311aeb649eba', add: { chainName: 'Robinhood Chain', nativeCurrency: eth, rpcUrls: ['https://robinhood-rpc.publicnode.com'], blockExplorerUrls: ['https://explorer.robinhood.com'] } },
];
const page = readFileSync(new URL('./deploy-curve.template.html', import.meta.url), 'utf8')
  .replace('__FACTORY__', FACTORY).replace('__CURVE__', CURVE).replace('__RESCUE__', RESCUE).replace('__NETS__', JSON.stringify(NETS));
writeFileSync(new URL('./deploy-curve.html', import.meta.url), page);
console.log('wrote deploy-curve.html');
