/** Raised on window when the Ethereum-style account of the wallet page changes. */
export const EVM_ACCOUNT_EVENT = 'aretia:evm-account';

/** The connected Ethereum-style wallet's provider (EIP-1193), set by whichever part of the page connected it; Perps signs through it. */
export interface Eip1193Like {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}
let currentProvider: Eip1193Like | null = null;
export const setEvmProvider = (p: Eip1193Like | null): void => {
  currentProvider = p;
};
export const evmProvider = (): Eip1193Like | null => currentProvider;
