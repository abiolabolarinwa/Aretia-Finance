/**
 * GiftCard's bridge to the wallets Aretia already uses (no new wallet system): Ethereum-style wallets through the same EvmSession the
 * swap uses, and the Solana wallet connected in the sidebar (window.AretiaWallet), whose signed transaction is checked byte for byte
 * against the one built here before it is sent. Every send waits for the wallet's own approval; nothing here holds a key.
 */
import type { EvmSession } from '../swings/chains/evmSession.js';
import type * as Web3 from '@solana/web3.js';
import { FEE_WALLET_SOL, type NetworkView } from './networks.js';
import { ATA_PROGRAM, evmAllowanceCall, evmBalanceCall, fromHex, SPL_TOKEN, type EvmTx, type Meta } from './txs.js';

export type TxOutcome = 'confirmed' | 'failed' | 'pending';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const b = (await r.json()) as { result?: unknown; error?: { message?: string } };
  if (b.error) throw new Error(b.error.message ?? 'The network refused the request.');
  return b.result;
}

// ---- Ethereum-style -----------------------------------------------------------------------------------------------------------
let evmSession: EvmSession | null = null;
/** The wallet page hands over its own EvmSession, so GiftCard uses the wallet Aretia already has connected (email wallet included). */
/**
 * True for the email wallet's (Privy) "not ready yet" error: its hidden wallet page had not finished loading, and Privy guarantees
 * nothing was sent. Only that stage is retried; a request that may have reached the wallet is never sent twice.
 */
export function notReadyYet(e: unknown): boolean {
  const x = e as { stage?: unknown; message?: unknown } | null;
  return !!x && (x.stage === 'ready' || (typeof x.message === 'string' && x.message.includes('took too long to become ready')));
}
/** Runs a wallet request, waiting for the email wallet to finish loading (up to about 30 s more) when it was not ready yet. */
export async function whenReady<T>(run: () => Promise<T>, tries = 6, gapMs = 5_000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (i >= tries || !notReadyYet(e)) throw e;
      await new Promise((ok) => setTimeout(ok, gapMs));
    }
  }
}

export function usePageEvm(s: EvmSession): void {
  evmSession = s;
}
async function session(): Promise<EvmSession> {
  if (!evmSession) {
    const { EvmSession } = await import('../swings/chains/evmSession.js');
    evmSession = new EvmSession();
  }
  return evmSession;
}

export async function evmWallets(): Promise<{ id: string; name: string; icon: string | null }[]> {
  const s = await session();
  return (await s.discover()).map((w) => ({ id: w.info.uuid, name: w.info.name, icon: typeof w.info.icon === 'string' ? w.info.icon : null }));
}
export async function connectEvm(id: string): Promise<{ address: string; name: string | null; sign(message: string): Promise<string> }> {
  const s = await session();
  const address = await s.connect(id);
  const hex = (m: string): string => '0x' + [...new TextEncoder().encode(m)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { address, name: s.walletName, sign: (m) => whenReady(() => s.adapter!.signMessage(hex(m), address)) };
}
export async function evmAccount(): Promise<string | null> {
  return evmSession?.account ?? null;
}

const call = (net: NetworkView, c: { to: string; data: string }): Promise<unknown> => jsonRpc(net.rpc, 'eth_call', [c, 'latest']);
export async function evmUsdcBalance(net: NetworkView, owner: string): Promise<bigint> {
  return BigInt(String(await call(net, evmBalanceCall(net.usdc!, owner))));
}
export async function evmAllowance(net: NetworkView, owner: string): Promise<bigint> {
  return BigInt(String(await call(net, evmAllowanceCall(net.usdc!, owner, net.contract!))));
}
/** A rough network fee for `gasUnits`, in the chain's coin (wei), or null when it cannot be read. */
export async function evmFeeWei(net: NetworkView, gasUnits: bigint): Promise<bigint | null> {
  try {
    return BigInt(String(await jsonRpc(net.rpc, 'eth_gasPrice', []))) * gasUnits;
  } catch {
    return null;
  }
}

/** Switches the wallet to the gift's network; for one it does not know yet (Arc), asks it to add the network first. */
async function switchOrAdd(a: { switchChain(id: number): Promise<void>; request(method: string, params?: unknown[]): Promise<unknown>; getChainId(): Promise<number> }, net: NetworkView): Promise<void> {
  try {
    await a.switchChain(net.chainId!);
  } catch (e) {
    if (!net.addParams || /reject|denied|cancel/i.test(String((e as Error)?.message ?? e))) throw e;
    try {
      await a.request('wallet_addEthereumChain', [{ chainId: '0x' + net.chainId!.toString(16), ...net.addParams }]);
    } catch {
      throw new Error(`Your wallet could not add ${net.name}. Add it in the wallet and try again.`);
    }
    if ((await a.getChainId()) !== net.chainId) await a.switchChain(net.chainId!);
  }
}

/** Puts the wallet on the right network, checks the account is the one reviewed, and has the wallet send. Returns the hash. */
export async function evmSend(net: NetworkView, tx: EvmTx): Promise<string> {
  const s = await session();
  const a = s.adapter;
  if (!a) throw new Error('Connect your wallet first.');
  const account = (await a.getAccounts())[0];
  if (!account || account.toLowerCase() !== tx.from.toLowerCase()) throw new Error('The account selected in your wallet changed. Review the gift again.');
  if ((await a.getChainId()) !== net.chainId) await switchOrAdd(a, net);
  if ((await a.getChainId()) !== net.chainId) throw new Error(`Switch your wallet to ${net.name} and try again.`);
  return whenReady(() => a.sendTransaction(tx));
}
export async function evmWait(net: NetworkView, hash: string, timeoutMs = 180_000): Promise<TxOutcome> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = (await jsonRpc(net.rpc, 'eth_getTransactionReceipt', [hash]).catch(() => null)) as { status?: string } | null;
    if (r?.status) return r.status === '0x1' ? 'confirmed' : 'failed';
    await sleep(2500);
  }
  return 'pending';
}

/**
 * The wallet the person is already signed in to Aretia with, as a signer: the sidebar Solana wallet first, else the connected
 * Ethereum-style one (an email sign-in's wallet is one of these). Null when nothing is connected. No wallet is searched for.
 */
export function connectedSigner(family?: 'evm' | 'solana'): { family: 'evm' | 'solana'; address: string; sign(m: string): Promise<string> } | null {
  const sol = family === 'evm' ? null : solanaSigner();
  if (sol) return { family: 'solana', ...sol };
  if (family === 'solana') return null;
  const s = evmSession;
  const account = s?.account;
  if (account && s.adapter) {
    const hex = (m: string): string => '0x' + [...new TextEncoder().encode(m)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { family: 'evm', address: account, sign: (m) => whenReady(() => s.adapter!.signMessage(hex(m), account)) };
  }
  return null;
}
/** The connected Ethereum-style wallet as a plain EIP-1193 provider, for moving USDC to Arc through Relay (giftcard/topup.ts). */
export function evmProvider(): { provider: { request(a: { method: string; params?: unknown[] }): Promise<unknown> }; account: string } | null {
  const s = evmSession;
  const a = s?.adapter;
  if (!s?.account || !a) return null;
  return { account: s.account, provider: { request: ({ method, params }) => whenReady(() => a.request(method, params ?? [])) } };
}
/** Opens Aretia's own Connect (wallet or email), the button at the top of the wallet page. */
export function openConnect(): void {
  document.querySelector<HTMLElement>('[data-connect]')?.click();
}

// ---- Solana ---------------------------------------------------------------------------------------------------------------------
type SolCtx = { signTransaction?: (tx: Web3.Transaction) => Promise<Web3.Transaction> };
type AretiaWallet = { getState(): { account: { address: string } | null }; getWalletContextState(): unknown };
const sidebar = (): AretiaWallet | undefined => (window as unknown as { AretiaWallet?: AretiaWallet }).AretiaWallet;

/** The Solana wallet connected in the sidebar, if any. */
export function solanaAccount(): string | null {
  return sidebar()?.getState().account?.address ?? null;
}
export function solanaSigner(): { address: string; sign(m: string): Promise<string> } | null {
  const w = sidebar();
  const address = w?.getState().account?.address;
  const ctx = w?.getWalletContextState() as { signMessage?: (m: Uint8Array) => Promise<Uint8Array> } | undefined;
  if (!address || !ctx?.signMessage) return null;
  return { address, sign: async (m) => btoa(String.fromCharCode(...(await whenReady(() => ctx.signMessage!(new TextEncoder().encode(m)))))) };
}

async function solRpc<T>(net: NetworkView, method: string, params: unknown[]): Promise<T> {
  if (!net.testnet) return (await import('../scripts/walletSend.js')).rpcCall<T>(method, params);
  return (await jsonRpc(net.rpc, method, params)) as T;
}

export interface SolGiftAddresses {
  gift: string;
  vault: string;
  senderToken: string;
  recipientToken: string;
  feeToken: string;
}
/** The gift record (["gift", sender, id]) and vault (["vault", gift]) addresses, and both parties' USDC accounts. */
export async function solAddresses(net: NetworkView, sender: string, recipient: string, id: bigint): Promise<SolGiftAddresses> {
  const { loadWeb3 } = await import('../scripts/walletSend.js');
  const w3 = await loadWeb3();
  const program = new w3.PublicKey(net.contract!);
  const mint = new w3.PublicKey(net.usdc!);
  const idBytes = new Uint8Array(8);
  new DataView(idBytes.buffer).setBigUint64(0, id, true);
  const s = new w3.PublicKey(sender);
  const gift = w3.PublicKey.findProgramAddressSync([new TextEncoder().encode('gift'), s.toBytes(), idBytes], program)[0];
  const vault = w3.PublicKey.findProgramAddressSync([new TextEncoder().encode('vault'), gift.toBytes()], program)[0];
  const ata = (owner: string): string => w3.PublicKey.findProgramAddressSync([new w3.PublicKey(owner).toBytes(), new w3.PublicKey(SPL_TOKEN).toBytes(), mint.toBytes()], new w3.PublicKey(ATA_PROGRAM))[0].toBase58();
  return { gift: gift.toBase58(), vault: vault.toBase58(), senderToken: ata(sender), recipientToken: ata(recipient), feeToken: ata(FEE_WALLET_SOL) };
}

export async function solUsdcBalance(net: NetworkView, owner: string): Promise<bigint> {
  const a = await solAddresses(net, owner, owner, 0n);
  const r = await solRpc<{ value?: { amount?: string } } | null>(net, 'getTokenAccountBalance', [a.senderToken, { commitment: 'confirmed' }]).catch(() => null);
  return BigInt(r?.value?.amount ?? '0');
}

/** Builds one instruction, has the sidebar wallet sign it (checked unchanged), sends it, and returns the signature. */
export async function solSend(net: NetworkView, payer: string, accounts: Meta[], data: Uint8Array): Promise<string> {
  const w = sidebar();
  if (w?.getState().account?.address !== payer) throw new Error('Connect this Solana wallet in Aretia first.');
  const ctx = w.getWalletContextState() as SolCtx;
  if (!ctx.signTransaction) throw new Error('The connected wallet cannot sign from this page.');
  const { loadWeb3 } = await import('../scripts/walletSend.js');
  const { checkSignedTransaction } = await import('../scripts/walletSignedCheck.js');
  const w3 = await loadWeb3();
  const ix = new w3.TransactionInstruction({ programId: new w3.PublicKey(net.contract!), keys: accounts.map(([a, isWritable, isSigner]) => ({ pubkey: new w3.PublicKey(a), isWritable, isSigner })), data: data as unknown as Buffer });
  const { value } = await solRpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(net, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const tx = new w3.Transaction({ feePayer: new w3.PublicKey(payer), blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight }).add(ix);
  const signed = await whenReady(() => ctx.signTransaction!(tx));
  const checked = checkSignedTransaction(w3, tx, signed);
  if (!checked.ok) throw new Error(`The wallet returned a different transaction from the one shown (${checked.reason}). Nothing was sent.`);
  const wire = signed.serialize();
  return solRpc<string>(net, 'sendTransaction', [btoa(String.fromCharCode(...wire)), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
}
export async function solWait(net: NetworkView, signature: string, timeoutMs = 90_000): Promise<TxOutcome> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await solRpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>(net, 'getSignatureStatuses', [[signature], { searchTransactionHistory: true }]).catch(() => null);
    const s = r?.value[0];
    if (s) {
      if (s.err !== null) return 'failed';
      if (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized') return 'confirmed';
    }
    await sleep(2000);
  }
  return 'pending';
}
export { fromHex };
