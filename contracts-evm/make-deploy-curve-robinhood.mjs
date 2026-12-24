// Builds deploy-curve-robinhood.html: three deployments on Robinhood Chain, one after the other, from the owner's own wallet.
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
const NET = {
  name: 'Robinhood Chain', chainId: 4663,
  feeTo: '0xeb8725e16e504036c2166aa47804d88ecc4d0945',
  factoryFeeWei: '4200000000000000', // 0.0042 ETH per token, as on Ethereum
  router: '0x89e5db8b5aa49aa85ac63f691524311aeb649eba', // Uniswap V2 router on Robinhood Chain
  add: { chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://robinhood-rpc.publicnode.com'], blockExplorerUrls: ['https://explorer.robinhood.com'] },
};
const page = readFileSync(new URL('./deploy-curve-robinhood.template.html', import.meta.url), 'utf8')
  .replace('__FACTORY__', FACTORY).replace('__CURVE__', CURVE).replace('__RESCUE__', RESCUE).replace('__NET__', JSON.stringify(NET));
writeFileSync(new URL('./deploy-curve-robinhood.html', import.meta.url), page);
console.log('wrote deploy-curve-robinhood.html');
