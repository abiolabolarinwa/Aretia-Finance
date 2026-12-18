/**
 * Private mode's Railgun engine, run in the person's browser. Loaded only when they open Private mode (dynamic import), so
 * the rest of the wallet does not carry it.
 *
 * Keys: the person signs PRIVATE_WALLET_MESSAGE with their own EVM wallet; the signature is hashed on the device into the
 * private wallet's recovery phrase and into the key that encrypts it in this browser's storage. Neither the signature nor
 * anything made from it is ever sent to Aretia. The same wallet signing the same message gives the same private wallet on any
 * device. Wallets whose signatures are not repeatable (some smart-contract wallets) are refused, as they would lose access.
 */
import { keccak256, Mnemonic, sha256, toUtf8Bytes, getBytes, concat } from 'ethers';
import { PRIVATE_WALLET_MESSAGE, privateNetwork, type PrivateChainId } from './core';

/** Test builds use Sepolia and Polygon Amoy (PUBLIC_PRIVATE_MODE_TESTNET=1). */
export const TESTNET = import.meta.env.PUBLIC_PRIVATE_MODE_TESTNET === '1';
export const net = (chain: PrivateChainId) => privateNetwork(chain, TESTNET);

/**
 * Railgun proof-of-innocence nodes (deposits from listed stolen or sanctioned funds cannot be spent privately). The default
 * is the public aggregator node Railgun's developer docs use in their engine setup ("run by the community", not a Railgun
 * guarantee): docs.railgun.org/developer-guide/wallet/getting-started/5.-start-the-railgun-privacy-engine. Set
 * PUBLIC_RAILGUN_POI_NODES (comma-separated https URLs) to use other nodes, such as Aretia's own.
 */
export const DEFAULT_POI_NODES = ['https://ppoi.fdi.network'];
export function poiNodes(setting: string | undefined): string[] {
  const own = String(setting ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^https:\/\/[^\s/]+/.test(u));
  return own.length ? own : DEFAULT_POI_NODES;
}
const POI_NODES = poiNodes(import.meta.env.PUBLIC_RAILGUN_POI_NODES);

export interface SignFn {
  (message: string): Promise<string>;
}

/** Turns a signature into the private wallet's phrase and storage key. Exported for tests: it must never change. */
export function keysFromSignature(signature: string): { mnemonic: string; encryptionKey: string } {
  const sig = getBytes(signature);
  const entropy = getBytes(keccak256(concat([toUtf8Bytes('aretia-private-mnemonic'), sig]))).slice(0, 16);
  const mnemonic = Mnemonic.fromEntropy(entropy).phrase;
  const encryptionKey = sha256(concat([toUtf8Bytes('aretia-private-storage'), sig])).slice(2);
  return { mnemonic, encryptionKey };
}

type Wallet = typeof import('@railgun-community/wallet');
let started: Promise<Wallet> | null = null;

/** Starts the engine once per page: browser storage, proof files cached in the browser, prover, network readers. */
function start(): Promise<Wallet> {
  started ??= (async () => {
    // The engine expects Node's globals; give it the browser equivalents before it loads.
    const g = globalThis as unknown as { global?: unknown; Buffer?: unknown; process?: { env: Record<string, string>; version: string; browser: boolean; nextTick?: unknown } };
    g.global ??= globalThis;
    g.Buffer ??= (await import('buffer')).Buffer;
    g.process ??= { env: {}, version: '', browser: true, nextTick: (fn: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => fn(...a)) };
    const [w, { default: LevelJs }, { groth16 }] = await Promise.all([import('@railgun-community/wallet'), import('level-js'), import('snarkjs')]);
    const cache = await caches.open('aretia-private-artifacts');
    const store = new w.ArtifactStore(
      async (path) => {
        const r = await cache.match('/' + path);
        return r ? Buffer.from(await r.arrayBuffer()) : null;
      },
      async (_dir, path, item) => cache.put('/' + path, new Response(typeof item === 'string' ? item : new Uint8Array(item))),
      async (path) => !!(await cache.match('/' + path)),
    );
    await w.startRailgunEngine('aretia', new LevelJs('aretia-private'), false, store, false, false, POI_NODES);
    w.getProver().setSnarkJSGroth16(groth16 as never);
    return w;
  })();
  started.catch(() => (started = null));
  return started;
}

/** Connects the engine to one network's chain readers (once per network). */
const loaded = new Set<PrivateChainId>();
async function useChain(w: Wallet, chain: PrivateChainId): Promise<void> {
  if (loaded.has(chain)) return;
  const { evmChainId, railgun, rpc } = net(chain);
  await w.loadProvider(
    { chainId: evmChainId, providers: rpc.map((provider, i) => ({ provider, priority: i + 1, weight: 2 - i, maxLogsPerBatch: 1, stallTimeout: 2500 })) },
    railgun as never,
  );
  loaded.add(chain);
}

export interface PrivateWallet {
  id: string;
  /** The 0zk address others pay privately. */
  address: string;
}

/**
 * Opens (or makes, the first time) the person's private wallet. Asks their wallet to sign twice the first time to check the
 * signature repeats; a wallet that signs differently each time is refused.
 */
export async function openPrivateWallet(sign: SignFn, chain: PrivateChainId): Promise<PrivateWallet> {
  const first = await sign(PRIVATE_WALLET_MESSAGE);
  const again = await sign(PRIVATE_WALLET_MESSAGE);
  if (first.toLowerCase() !== again.toLowerCase())
    throw new Error('Your wallet signs this message differently each time, so it could not reopen your private wallet later. Use a regular wallet such as MetaMask, Rabby or Trust Wallet.');
  const w = await start();
  await useChain(w, chain);
  const { mnemonic, encryptionKey } = keysFromSignature(first);
  const info = await w.createRailgunWallet(encryptionKey, mnemonic, undefined);
  return { id: info.id, address: info.railgunAddress };
}

/**
 * The shield transaction for moving `amount` of `token` into the private wallet (the 5% fee is a separate transfer, made
 * first: see flow.ts). Returns the transaction for the person's wallet to sign.
 */
export async function shieldTx(sign: SignFn, chain: PrivateChainId, zkAddress: string, token: string, amount: bigint): Promise<{ to: string; data: string; value?: bigint }> {
  const w = await start();
  await useChain(w, chain);
  const { TXIDVersion } = await import('@railgun-community/shared-models');
  const shieldKey = keccak256(await sign(w.getShieldPrivateKeySignatureMessage()));
  const network = net(chain).railgun as never;
  const { transaction } = await w.populateShield(TXIDVersion.V2_PoseidonMerkle, network, shieldKey, [{ tokenAddress: token, amount, recipientAddress: zkAddress }], []);
  return { to: String(transaction.to), data: String(transaction.data), value: transaction.value ? BigInt(transaction.value) : undefined };
}

/** The Railgun contract that takes shielded tokens on this network (the one the person approves). */
export async function railgunContract(chain: PrivateChainId): Promise<string> {
  const { NETWORK_CONFIG } = await import('@railgun-community/shared-models');
  return NETWORK_CONFIG[net(chain).railgun as keyof typeof NETWORK_CONFIG].proxyContract;
}
