/* global process */
// Reads the Sepolia GiftCard straight from the chain: every gift's status and amount, the escrow total, and the fee wallet's USDC.
// Run: node scripts/giftcard-live/read-evm.mjs [contract]
import { createPublicClient, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const CONTRACT = process.argv[2] ?? '0xd5a6e074afc75cd6ef4f3e8848ec36512f2b2745';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const S = ['none', 'pending', 'redeemed', 'declined', 'cancelled', 'refunded', 'expired'];
const abi = parseAbi(['function giftCount() view returns (uint256)', 'function getGiftCardStatus(uint256) view returns (uint8)', 'function totalEscrowed() view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function feeWallet() view returns (address)']);
const p = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
const n = await p.readContract({ address: CONTRACT, abi, functionName: 'giftCount' });
console.log('contract', CONTRACT, 'block', await p.getBlockNumber(), 'feeWallet', await p.readContract({ address: CONTRACT, abi, functionName: 'feeWallet' }).catch(() => 'none (no-fee contract)'));
for (let i = 1n; i <= n; i++) console.log(`gift ${i}: ${S[await p.readContract({ address: CONTRACT, abi, functionName: 'getGiftCardStatus', args: [i] })]}`);
console.log('totalEscrowed', await p.readContract({ address: CONTRACT, abi, functionName: 'totalEscrowed' }), 'contract USDC', await p.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [CONTRACT] }), 'fee wallet USDC', await p.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [FEE_WALLET] }));
