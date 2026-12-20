// Which test network the live GiftCard scripts talk to: GIFTCARD_NET=sepolia (default) or arc (Circle's Arc testnet).
// On Arc, USDC is also the gas token: the ERC-20 at 0x3600... (6 decimals) and the native balance (18 decimals) are the same money.
import process from 'node:process';
import { defineChain } from 'viem';
import { sepolia } from 'viem/chains';
const arcTestnet = defineChain({
  id: 5042002, name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.testnet.arc.io'] } },
});
const NETS = {
  sepolia: { chain: sepolia, rpc: 'https://ethereum-sepolia-rpc.publicnode.com', usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', gasName: 'ETH', recipientGas: '0.01', faucet: 'faucet.circle.com, Ethereum Sepolia' },
  arc: { chain: arcTestnet, rpc: 'https://rpc.testnet.arc.io', usdc: '0x3600000000000000000000000000000000000000', gasName: 'USDC (gas)', recipientGas: '0.5', faucet: 'faucet.circle.com, Arc Testnet' },
};
export const NET_NAME = process.env.GIFTCARD_NET ?? 'sepolia';
export const NET = NETS[NET_NAME];
if (!NET) throw new Error(`GIFTCARD_NET must be one of ${Object.keys(NETS).join(', ')}`);
