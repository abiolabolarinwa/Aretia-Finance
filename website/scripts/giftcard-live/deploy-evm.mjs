/* global process */
// Deploys contracts-evm/AretiaGiftCard.sol on SEPOLIA ONLY with the test deployer key, using the same constructor as the deploy page:
// (Circle test USDC, 1 USDC, 10,000 USDC, Aretia management fee wallet). Prints the new address. Never for mainnet.
// Run: node scripts/giftcard-live/deploy-evm.mjs
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, http, formatEther } from 'viem';
import { NET, NET_NAME } from './net.mjs';
import { privateKeyToAccount } from 'viem/accounts';

const USDC = NET.usdc;
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const RPC = NET.rpc;
const art = JSON.parse(readFileSync(new URL('../../../contracts-evm/AretiaGiftCard.artifact.json', import.meta.url), 'utf8')).gift;
const acct = privateKeyToAccount(JSON.parse(readFileSync(join(homedir(), '.config/aretia/giftcard-evm-testnet-deployer.json'), 'utf8')).privateKey);
const pub = createPublicClient({ chain: NET.chain, transport: http(RPC) });
const wal = createWalletClient({ account: acct, chain: NET.chain, transport: http(RPC) });
if ((await pub.getChainId()) !== NET.chain.id) throw new Error(`not ${NET_NAME}`);
console.log(`deployer ${acct.address}: ${formatEther(await pub.getBalance({ address: acct.address }))} ETH`);
const hash = await wal.deployContract({ abi: art.abi, bytecode: '0x' + art.bytecode.replace(/^0x/, ''), args: [USDC, 1_000_000n, 10_000_000_000n, FEE_WALLET] });
const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
if (r.status !== 'success') { console.log('FAILED', hash); process.exit(1); }
console.log(`deployed ${r.contractAddress} tx ${hash}`);
