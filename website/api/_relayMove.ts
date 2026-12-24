/**
 * Core of POST /api/relay-move: the server-side door to Relay (relay.link) for the perps Funds sheet's "Move from another network".
 * Relay needs an API key on quotes since 2026-10-02 (RELAY_API_KEY, a server environment variable, never sent to the browser).
 *
 * The browser cannot choose what is asked. It names only the source network, the amount and its wallet; the server fills in the rest:
 * the source token is that network's USDC, the destination is native USDC on Arbitrum, the recipient is the same wallet, and the trade
 * is EXACT_INPUT. A second action reads a request's status. Upstream error bodies are never passed on.
 * Without RELAY_API_KEY the endpoint answers 503 "not configured".
 */
import { isOriginAllowed, overLimit, type ProxyEnv } from './_rpcProxy.js';

export const RELAY_QUOTE_URL = 'https://api.relay.link/quote/v3';
export const RELAY_STATUS_URL = 'https://api.relay.link/intents/status/v3';
/** Where the money goes: native USDC on Arbitrum One. */
export const RELAY_DESTINATION = { chainId: 42161, currency: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' } as const;
/** The networks USDC may come from, and that network's USDC. */
export const RELAY_SOURCES: Readonly<Record<number, string>> = {
  1: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  56: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
  137: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359',
  8453: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
};
/** Networks whose USDC Relay can move by a signed authorization (EIP-3009), so the person needs no gas coin there. */
export const RELAY_PERMIT_CHAINS: ReadonlySet<number> = new Set([56, 1, 137, 8453, 42161, 4663]);
/** Robinhood Chain and its dollar coin, USDG (owner 2026-12-21: part of the one balance). Not a source for moves into perps. */
const USDG: Readonly<Record<number, string>> = { 4663: '0x5fc5360d0400a0fd4f2af552add042d716f1d168' };
/** Where tokens are bought and sold in the Buy / Sell box, each with the dollar coin a sale there pays. */
export const TRADE_CHAINS: Readonly<Record<number, string>> = { ...RELAY_SOURCES, ...USDG };
/** What a token buy may be paid from, with Robinhood's USDG. */
export const PAY_CHAINS = (id: number): string | undefined => BUY_ORIGINS[id] ?? USDG[id];
/** Where a token buy may be paid from: the move sources and Arbitrum's USDC (owner 2026-12-18: USDC on Arbitrum buys tokens too). */
export const BUY_ORIGINS: Readonly<Record<number, string>> = { ...RELAY_SOURCES, 42161: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' };
export const RELAY_PERMIT_URL = 'https://api.relay.link/execute/permits/v2';
const MAX_BODY_BYTES = 4096;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const UPSTREAM_TIMEOUT_MS = 12_000;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const DIGITS = /^[0-9]{1,78}$/;
const REQUEST_ID = /^0x[0-9a-fA-F]{64}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** USDC on Solana straight into the perps balance on Hyperliquid (Relay's ids). */
export const RELAY_SOLANA = { chainId: 792703809, usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } as const;
/** The most of the destination network's own coin that may be asked for with a buy, in dollars with 6 decimals. */
export const MAX_COIN = 5_000_000n;
/** Aretia's 0.58% on buys of a Solana token with another network's USDC (owner 2026-12-18), to the EVM fee wallet, collected by Relay. */
export const ARETIA_APP_FEE = { recipient: '0xeb8725e16e504036c2166aa47804d88ecc4d0945', fee: '58' } as const;
export const RELAY_PERPS = { chainId: 1337, currency: '0x00000000000000000000000000000000' } as const;
export const RELAY_AUTHORIZE_URL = 'https://api.relay.link/authorize';
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
/** Circle's Arc and its USDC (Relay chain 5042, checked 2026-12-20). */
export const ARC = { chainId: 5042, usdc: '0x3600000000000000000000000000000000000000' } as const;

export interface RelayEnv extends ProxyEnv {
  RELAY_API_KEY?: string;
}
export interface RelayInput {
  method: string;
  origin: string | null;
  ip: string;
  contentType: string | null;
  body: string;
  env: RelayEnv;
  fetchImpl: typeof fetch;
  now: number;
}
export interface RelayOutput {
  status: number;
  body: string;
  headers: Record<string, string>;
}

const fail = (status: number, error: string, message: string, headers: Record<string, string>): RelayOutput => ({
  status,
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({ error, message }),
});

export async function handleRelayMove(input: RelayInput): Promise<RelayOutput> {
  const { env } = input;
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  if (input.method !== 'POST') return fail(405, 'method', 'Use POST.', { ...headers, allow: 'POST, OPTIONS' });
  if (!allowed) return fail(403, 'origin', 'This origin is not allowed.', headers);
  if (!(input.contentType ?? '').toLowerCase().includes('application/json')) return fail(415, 'content-type', 'Send JSON.', headers);
  if (new TextEncoder().encode(input.body).length > MAX_BODY_BYTES) return fail(413, 'too-large', 'Request too large.', headers);
  let p: Record<string, unknown>;
  try {
    const v = JSON.parse(input.body) as unknown;
    p = typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return fail(400, 'json', 'Invalid JSON.', headers);
  }

  const key = env.RELAY_API_KEY?.trim();
  if (!key) return fail(503, 'not-configured', 'Moving USDC from other networks is not switched on yet.', headers);
  if (overLimit(`relay:${input.ip}`, input.now)) return fail(429, 'rate-limit', 'Too many requests. Try again in a minute.', { ...headers, 'retry-after': '60' });

  let url: string;
  let init: RequestInit;
  if (p.action === 'permit') {
    // Hands a signed USDC authorization to Relay. Relay checks the signature against the request it quoted; Aretia only passes it on.
    const b = p.body;
    const pb = typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
    if (typeof p.signature !== 'string' || !SIGNATURE.test(p.signature)) return fail(400, 'signature', 'Invalid signature.', headers);
    if (!pb || typeof pb.requestId !== 'string' || !REQUEST_ID.test(pb.requestId)) return fail(400, 'request', 'Invalid request.', headers);
    // Permit2 signatures (BNB Chain) go to Relay's first permit endpoint, as its quote says; USDC authorizations to v2.
    const permitUrl = p.endpoint === '/execute/permits' ? 'https://api.relay.link/execute/permits' : RELAY_PERMIT_URL;
    url = `${permitUrl}?${new URLSearchParams({ signature: p.signature })}`;
    init = { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(pb) };
  } else if (p.action === 'authorize') {
    // Withdraw from perps (owner 2026-12-19, free): hands Relay the signed nonce-mapping that ties the person's Hyperliquid send to the quote.
    const b = p.body;
    const pb = typeof b === 'object' && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
    if (typeof p.signature !== 'string' || !SIGNATURE.test(p.signature)) return fail(400, 'signature', 'Invalid signature.', headers);
    if (!pb || pb.type !== 'nonce-mapping' || typeof pb.wallet !== 'string' || !EVM_ADDRESS.test(pb.wallet)) return fail(400, 'request', 'Invalid request.', headers);
    url = `${RELAY_AUTHORIZE_URL}?${new URLSearchParams({ signature: p.signature })}`;
    init = { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(pb) };
  } else if (p.action === 'withdraw') {
    // Perps USDC to the same wallet's USDC on Arbitrum through Relay, with no Aretia fee (owner 2026-12-19: withdrawals free).
    // The browser sends the amount in 6 decimals; perps USDC on Relay has 8.
    const { amount, user } = p;
    if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return fail(400, 'user', 'Invalid wallet address.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ user, recipient: user, originChainId: RELAY_PERPS.chainId, destinationChainId: 42161, originCurrency: RELAY_PERPS.currency, destinationCurrency: ARB_USDC, amount: (BigInt(amount) * 100n).toString(), tradeType: 'EXACT_INPUT' }),
    };
  } else if (p.action === 'status') {
    if (typeof p.requestId !== 'string' || !REQUEST_ID.test(p.requestId)) return fail(400, 'request', 'Invalid request id.', headers);
    url = `${RELAY_STATUS_URL}?${new URLSearchParams({ requestId: p.requestId })}`;
    init = { headers: { 'x-api-key': key } };
  } else if (p.action === 'solana-quote') {
    // Solana USDC to the perps balance of the person's own perps account (`account`); the browser checks the answer again.
    const { solanaUser, account, amount } = p;
    if (typeof solanaUser !== 'string' || !SOLANA_ADDRESS.test(solanaUser)) return fail(400, 'user', 'Invalid Solana address.', headers);
    if (typeof account !== 'string' || !EVM_ADDRESS.test(account)) return fail(400, 'account', 'Invalid perps account.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ user: solanaUser, recipient: account, originChainId: RELAY_SOLANA.chainId, destinationChainId: RELAY_PERPS.chainId, originCurrency: RELAY_SOLANA.usdc, destinationCurrency: RELAY_PERPS.currency, amount, tradeType: 'EXACT_INPUT' }),
    };
  } else if (p.action === 'buy-solana' || p.action === 'buy-token') {
    // USDC on BNB Chain, Ethereum, Base or Polygon buys a Solana token, paid to the person's own Solana wallet (owner 2026-12-18).
    // The browser names the network, amount, both of its wallets and the token; Relay's answer is checked again before signing.
    // buy-token (owner 2026-12-18): the same, for a token on Ethereum, BNB Chain, Base or Polygon, paid to the same EVM wallet.
    const { originChainId, amount, user } = p;
    const dest = p.action === 'buy-solana' ? RELAY_SOLANA.chainId : p.destinationChainId;
    const solanaRecipient = p.action === 'buy-solana' ? p.solanaRecipient : p.recipient;
    const mint = p.action === 'buy-solana' ? p.mint : p.token;
    const toSolana = dest === RELAY_SOLANA.chainId;
    if (typeof originChainId !== 'number' || !PAY_CHAINS(originChainId)) return fail(400, 'chain', 'Unsupported network.', headers);
    // Same network allowed for buy-token (owner 2026-12-18: one Buy box on every chain): Relay swaps USDC to the token there.
    // Arc (owner 2026-12-24): only its USDC, to the same wallet, to pay for a GiftCard.
    const toArc = dest === ARC.chainId;
    if (typeof dest !== 'number' || (!toSolana && !toArc && !TRADE_CHAINS[dest]) || (toSolana && dest === originChainId)) return fail(400, 'destination', 'Unsupported network to buy on.', headers);
    if (toArc && (typeof mint !== 'string' || mint.toLowerCase() !== ARC.usdc || p.pay !== undefined || p.coin !== undefined)) return fail(400, 'token', 'Only USDC can be moved to Arc.', headers);
    if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return fail(400, 'user', 'Invalid wallet address.', headers);
    const addr = toSolana ? SOLANA_ADDRESS : EVM_ADDRESS;
    if (typeof solanaRecipient !== 'string' || !addr.test(solanaRecipient)) return fail(400, 'recipient', 'Invalid receiving address.', headers);
    if (!toSolana && solanaRecipient.toLowerCase() !== user.toLowerCase()) return fail(400, 'recipient', 'Tokens go to your own wallet.', headers);
    if (typeof mint !== 'string' || !addr.test(mint)) return fail(400, 'token', 'Invalid token.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    // One balance (owner 2026-12-21): some of the amount may arrive as that network's coin, so the token can be sold again later.
    const coin = p.coin;
    // Paid in the network's own coin (ETH, BNB, POL), on the token's own network only (owner 2026-12-22).
    const native = p.pay === 'native';
    if (p.pay !== undefined && (!native || toSolana || dest !== originChainId || coin !== undefined)) return fail(400, 'pay', 'Unsupported way to pay.', headers);
    if (coin !== undefined && (toSolana || dest === originChainId || typeof coin !== 'string' || !/^[0-9]{1,8}$/.test(coin) || BigInt(coin) <= 0n || BigInt(coin) > MAX_COIN)) return fail(400, 'coin', 'Invalid amount for network fees.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        user,
        recipient: solanaRecipient,
        originChainId,
        destinationChainId: dest,
        originCurrency: native ? '0x0000000000000000000000000000000000000000' : PAY_CHAINS(originChainId),
        destinationCurrency: mint,
        amount,
        tradeType: 'EXACT_INPUT',
        appFees: [ARETIA_APP_FEE],
        ...(coin !== undefined ? { topupGas: true, topupGasAmount: coin } : {}),
        ...(!native && RELAY_PERMIT_CHAINS.has(originChainId) ? { usePermit: true } : {}),
      }),
    };
  } else if (p.action === 'pool') {
    // The first half of a buy on a network whose coin the wallet does not have (owner 2026-12-21, one balance): USDC to the same wallet's
    // USDC on Arbitrum, by signature. No Aretia fee here: the buy that follows from Arbitrum carries it once.
    const { originChainId, amount, user } = p;
    if (typeof originChainId !== 'number' || !TRADE_CHAINS[originChainId]) return fail(400, 'chain', 'Unsupported network.', headers);
    if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return fail(400, 'user', 'Invalid wallet address.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ user, recipient: user, originChainId, destinationChainId: 42161, originCurrency: TRADE_CHAINS[originChainId], destinationCurrency: ARB_USDC, amount, tradeType: 'EXACT_INPUT', usePermit: true }),
    };
  } else if (p.action === 'sell-token') {
    // Sell (owner 2026-12-18): a token on Ethereum, BNB Chain, Base or Polygon becomes that network's USDC, paid to the same wallet,
    // with Aretia's 0.58%. The browser names the network, the token, the amount (in the token's units) and its wallet; nothing else.
    const { originChainId, amount, user, token } = p;
    if (typeof originChainId !== 'number' || !TRADE_CHAINS[originChainId]) return fail(400, 'chain', 'Unsupported network.', headers);
    if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return fail(400, 'user', 'Invalid wallet address.', headers);
    if (typeof token !== 'string' || !EVM_ADDRESS.test(token) || token.toLowerCase() === TRADE_CHAINS[originChainId]) return fail(400, 'token', 'Invalid token.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ user, recipient: user, originChainId, destinationChainId: originChainId, originCurrency: token, destinationCurrency: TRADE_CHAINS[originChainId], amount, tradeType: 'EXACT_INPUT', appFees: [ARETIA_APP_FEE] }),
    };
  } else {
    const { originChainId, amount, user } = p;
    if (typeof originChainId !== 'number' || !BUY_ORIGINS[originChainId]) return fail(400, 'chain', 'Unsupported network.', headers);
    if (typeof user !== 'string' || !EVM_ADDRESS.test(user)) return fail(400, 'user', 'Invalid wallet address.', headers);
    if (typeof amount !== 'string' || !DIGITS.test(amount) || BigInt(amount) <= 0n) return fail(400, 'amount', 'Invalid amount.', headers);
    url = RELAY_QUOTE_URL;
    init = {
      method: 'POST',
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        user,
        recipient: user,
        originChainId,
        // BNB Chain's USDC (Binance's copy) cannot go through Circle, and Arbitrum's would need ETH for gas there (owner 2026-12-19: moving
        // to perps must be free), so Relay takes both straight into the perps balance. Ethereum, Base and Polygon too (owner 2026-12-19), by signature, no gas.
        destinationChainId: RELAY_PERPS.chainId,
        originCurrency: BUY_ORIGINS[originChainId],
        destinationCurrency: RELAY_PERPS.currency,
        amount,
        tradeType: 'EXACT_INPUT',
        ...(RELAY_PERMIT_CHAINS.has(originChainId) ? { usePermit: true } : {}),
      }),
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await input.fetchImpl(url, { ...init, signal: controller.signal });
    const text = await res.text();
    if (res.status === 400 || res.status === 404 || res.status === 422) return fail(422, 'no-route', 'Relay cannot move that amount right now. Try a larger amount.', headers);
    if (!res.ok) return fail(res.status === 429 ? 429 : 502, 'upstream', 'Relay could not complete that request.', headers);
    return { status: 200, body: text, headers: { ...headers, 'content-type': 'application/json' } };
  } catch {
    return fail(504, 'timeout', 'Relay did not answer in time.', headers);
  } finally {
    clearTimeout(timer);
  }
}
