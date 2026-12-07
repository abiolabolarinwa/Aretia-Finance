// Compiles contracts-evm/AretiaGiftCard.sol (solc 0.8.26, optimizer 200 runs, EVM paris, like the other Aretia contracts) and the
// TEST-ONLY tokens in test-mocks/GiftMocks.sol. Needs solc-js 0.8.26 (run from contracts-evm/test after `npm i` there).
// Usage: node compile-giftcard.mjs <path to contracts-evm>
// Writes AretiaGiftCard.artifact.json ({ compiler, gift: { bytecode, deployedBytecode, abi, selectors } }),
// AretiaGiftCard.standard-input.json (for explorer verification) and test-mocks/GiftMocks.artifact.json.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const solc = (() => {
  try {
    return createRequire(join(process.cwd(), 'noop.js'))('solc');
  } catch {
    return createRequire(import.meta.url)('solc');
  }
})();
if (solc.version().indexOf('0.8.26') !== 0) throw new Error(`need solc 0.8.26, have ${solc.version()}`);
const dir = process.argv[2] ?? '.';
const settings = { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } } };
function build(path, file) {
  const input = { language: 'Solidity', sources: { [file]: { content: readFileSync(join(dir, path), 'utf8').replace(/\r\n/g, '\n') } }, settings };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  for (const e of out.errors ?? []) console.error(e.formattedMessage);
  if ((out.errors ?? []).some((e) => e.severity === 'error')) process.exit(1);
  return { input, contracts: out.contracts[file] };
}
const g = build('AretiaGiftCard.sol', 'AretiaGiftCard.sol');
const c = g.contracts.AretiaGiftCard;
writeFileSync(join(dir, 'AretiaGiftCard.artifact.json'), JSON.stringify({ compiler: 'solc 0.8.26, optimizer 200 runs, evm paris', gift: { bytecode: c.evm.bytecode.object, deployedBytecode: c.evm.deployedBytecode.object, abi: c.abi, selectors: c.evm.methodIdentifiers } }, null, 2) + '\n');
writeFileSync(join(dir, 'AretiaGiftCard.standard-input.json'), JSON.stringify(g.input, null, 2) + '\n');
console.log('AretiaGiftCard runtime bytes', c.evm.deployedBytecode.object.length / 2, 'sha256', createHash('sha256').update(Buffer.from(c.evm.deployedBytecode.object, 'hex')).digest('hex'));
const m = build('test-mocks/GiftMocks.sol', 'GiftMocks.sol');
const res = { compiler: 'solc 0.8.26, optimizer 200 runs, evm paris. TEST ONLY.' };
for (const [name, x] of Object.entries(m.contracts)) res[name] = { bytecode: x.evm.bytecode.object, abi: x.abi, selectors: x.evm.methodIdentifiers };
writeFileSync(join(dir, 'test-mocks', 'GiftMocks.artifact.json'), JSON.stringify(res, null, 2) + '\n');
console.log('mocks', Object.keys(res).filter((k) => k !== 'compiler').join(','));
