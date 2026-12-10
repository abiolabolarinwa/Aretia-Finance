/**
 * On-chain check for /api/record activity (api/_records.ts): a row is saved only when the chain (or Hyperliquid) shows that this
 * address really made this transaction and that it succeeded. Read-only public nodes; no keys.
 *
 * Answers 'ok' (save it), 'pending' (not on chain yet: the page asks again later) or 'no' (failed, someone else's, or unknown).
 */
export type Check = 'ok' | 'pending' | 'no';

/** Read nodes per chain name the page sends; GiftCard runs on test networks too, so those are tried after the main one. */
export const READ_NODES: Readonly<Record<string, string[]>> = {
  ethereum: ['https://ethereum-rpc.publicnode.com', 'https://ethereum-sepolia-rpc.publicnode.com'],
  bnb: ['https://bsc-rpc.publicnode.com', 'https://bsc-testnet-rpc.publicnode.com'],
  polygon: ['https://polygon-bor-rpc.publicnode.com'],
  base: ['https://base-rpc.publicnode.com', 'https://base-sepolia-rpc.publicnode.com'],
  robinhood: ['https://robinhood-rpc.publicnode.com'],
  arbitrum: ['https://arbitrum-one-rpc.publicnode.com'],
  optimism: ['https://optimism-rpc.publicnode.com'],
  avalanche: ['https://avalanche-c-chain-rpc.publicnode.com'],
  solana: ['https://solana-rpc.publicnode.com', 'https://api.devnet.solana.com'],
};

async function rpc(fetchImpl: typeof fetch, url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`rpc ${res.status}`);
  const b = (await res.json()) as { result?: unknown; error?: unknown };
  if (b.error) throw new Error('rpc error');
  return b.result ?? null;
}

async function checkEvm(fetchImpl: typeof fetch, nodes: string[], hash: string, address: string): Promise<Check> {
  let seen = false;
  for (const url of nodes) {
    try {
      const r = (await rpc(fetchImpl, url, 'eth_getTransactionReceipt', [hash])) as { status?: string; from?: string } | null;
      if (!r) continue;
      seen = true;
      return r.status === '0x1' && r.from?.toLowerCase() === address.toLowerCase() ? 'ok' : 'no';
    } catch {
      // try the next node
    }
  }
  return seen ? 'no' : 'pending';
}

async function checkSolana(fetchImpl: typeof fetch, nodes: string[], sig: string, address: string): Promise<Check> {
  for (const url of nodes) {
    try {
      const t = (await rpc(fetchImpl, url, 'getTransaction', [sig, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }])) as {
        meta?: { err?: unknown } | null;
        transaction?: { message?: { accountKeys?: { pubkey?: string; signer?: boolean }[] } };
      } | null;
      if (!t) continue;
      const signed = (t.transaction?.message?.accountKeys ?? []).some((k) => k.signer && k.pubkey === address);
      return t.meta && t.meta.err == null && signed ? 'ok' : 'no';
    } catch {
      // try the next node
    }
  }
  return 'pending';
}

async function checkPerps(fetchImpl: typeof fetch, chain: string, tx: string, address: string): Promise<Check> {
  const oid = Number(tx.replace(/^hl-/, ''));
  // Order ids are small; a millisecond time (the stand-in when no id came back) cannot be checked.
  if (!Number.isSafeInteger(oid) || oid <= 0 || oid > 1e12) return 'no';
  const url = chain === 'hyperliquid-testnet' ? 'https://api.hyperliquid-testnet.xyz/info' : 'https://api.hyperliquid.xyz/info';
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'orderStatus', user: address, oid }), signal: AbortSignal.timeout(8000) });
    if (!res.ok) return 'pending';
    const b = (await res.json()) as { status?: string };
    return b.status === 'order' ? 'ok' : 'no';
  } catch {
    return 'pending';
  }
}

export function checkActivity(fetchImpl: typeof fetch, a: { chain: string; tx: string; address: string; network: 'evm' | 'solana' }): Promise<Check> {
  if (a.chain.startsWith('hyperliquid-')) return a.network === 'evm' ? checkPerps(fetchImpl, a.chain, a.tx, a.address) : Promise.resolve('no');
  const nodes = READ_NODES[a.chain];
  if (!nodes) return Promise.resolve('no');
  if (a.chain === 'solana') return a.network === 'solana' ? checkSolana(fetchImpl, nodes, a.tx, a.address) : Promise.resolve('no');
  return a.network === 'evm' && a.tx.startsWith('0x') ? checkEvm(fetchImpl, nodes, a.tx, a.address) : Promise.resolve('no');
}
