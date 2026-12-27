/**
 * "Move from another network" in the perps Funds sheet: USDC on BNB Chain, Ethereum, Base or Polygon becomes native USDC on the
 * deposit network, through Relay (relay.link), asked through Aretia's /api/relay-move (which holds the key and fixes the destination).
 * Pure: it checks what Relay returns before anything reaches the wallet. The sheet sends the steps and follows the status.
 *
 * Checked on every transaction: it is on the source network, sent from this wallet, carries no native coin, and goes either to that
 * network's USDC (only an approve of a Relay contract, or a transfer to Relay's solver, for no more than the amount entered) or to one of
 * Relay's own contracts. Relay's quote must pay native USDC on the deposit network to this same wallet, at least 95% of what goes in.
 * What a Relay contract does inside is Relay's: Aretia cannot read it, so this is a trust in Relay, said plainly in the sheet.
 */

export interface MoveSource {
  chainId: number;
  name: string;
  usdc: string;
  decimals: number;
  rpc: string;
  explorer: string;
  native: string;
  /** USDC here can be moved by a signature (EIP-3009), so no gas coin is needed (Relay's supportsPermit, read 2026-12-03). */
  permit: boolean;
  /** The dollar coin's name, when it is not USDC. */
  dollar?: string;
}

export const MOVE_SOURCES: readonly MoveSource[] = [
  { chainId: 56, name: 'BNB Chain', usdc: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18, rpc: 'https://bsc-dataseed.binance.org', explorer: 'https://bscscan.com/tx/', native: 'BNB', permit: false },
  { chainId: 1, name: 'Ethereum', usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6, rpc: 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io/tx/', native: 'ETH', permit: true },
  { chainId: 8453, name: 'Base', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6, rpc: 'https://mainnet.base.org', explorer: 'https://basescan.org/tx/', native: 'ETH', permit: true },
  { chainId: 137, name: 'Polygon', usdc: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6, rpc: 'https://polygon-bor-rpc.publicnode.com', explorer: 'https://polygonscan.com/tx/', native: 'POL', permit: true },
];

/** Arbitrum USDC into perps through Relay, by signature only: no ETH needed (owner 2026-12-19; Relay supportsPermit, read 2026-12-18). */
export const ARB_TO_PERPS: MoveSource = { chainId: 42161, name: 'Arbitrum', usdc: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6, rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io/tx/', native: 'ETH', permit: true };
/** Robinhood Chain in the Buy / Sell box (owner 2026-12-21): its one dollar coin is Paxos's USDG, moved by signature like USDC. Not offered for perps moves. */
export const ROBINHOOD: MoveSource = { chainId: 4663, name: 'Robinhood Chain', usdc: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', decimals: 6, rpc: 'https://robinhood-rpc.publicnode.com', explorer: 'https://robinhoodchain.blockscout.com/tx/', native: 'ETH', permit: true, dollar: 'USDG' };
export const MOVE_DESTINATION = { chainId: 42161, usdc: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' } as const;
/** BNB Chain moves land straight in the perps balance: Relay's Hyperliquid id and its perps USDC (8 decimals). */
export const PERPS_DESTINATION = { chainId: 1337, usdc: '0x00000000000000000000000000000000' } as const;

/**
 * Relay's contracts on Ethereum, BNB Chain, Base and Polygon (RelayReceiver, ERC20Router, ApprovalProxy, their v3 pair, and the
 * multicaller), from https://api.relay.link/chains, read 2026-12-03. Relay changes them now and then: a quote aimed elsewhere is refused.
 */
export const RELAY_CONTRACTS: ReadonlySet<string> = new Set([
  '0xa5f565650890fba1824ee0f21ebbbf660a179934',
  '0x0729e2a4716d9f7dd17858d5d504426d228697f7',
  '0x5567954cd026cebfe486062cb75848e0f1c12e58',
  '0xb92fe925dc43a0ecde6c8b1a2709c170ec4fff4f',
  '0xccc88a9d1b4ed6b0eaba998850414b24f1c315be',
  '0x0000000000002bdbf1bf3279983603ec279cc6df',
  // Relay protocol v2 depository (chains[].protocol.v2.depository), the same on every network; live quotes use it since 2026-12.
  '0x4cd00e387622c35bddb9b4c962c136462338bc31',
]);
/** Relay's solver, which a plain USDC transfer may pay (Relay's "deposit" by transfer). */
export const RELAY_SOLVER = '0xf70da97812cb96acdf810712aa562db8dfa3dbef';
/** The least that must arrive, as a share of what goes in, for a USDC-to-USDC move. */
export const MIN_OUT_SHARE_BPS = 9_500n;
/** Small moves: up to this much (USDC, 6 decimals) may go to fees even when it is more than 5%, so a $2 balance can still move. The fee is shown before the person presses Move. */
export const SMALL_FEE_ALLOWANCE = 300_000n;

export interface MoveTx {
  to: string;
  data: string;
  value: string;
  chainId: number;
}
/** A gas-free step: the wallet signs a USDC authorization, and Aretia's server hands it to Relay, whose solver pays the gas. */
export interface MoveSign {
  typed: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> };
  post: { endpoint: string; body: Record<string, unknown> };
}
export type MoveStep = (MoveTx & { kind: 'tx'; label: string }) | (MoveSign & { kind: 'sign'; label: string });
export interface CheckedMove {
  requestId: string;
  /** In order, as Relay gives them. */
  steps: MoveStep[];
  /** True when nothing needs gas on the source network. */
  gasFree: boolean;
  /** USDC that arrives (6 decimals): expected and guaranteed least. */
  expectedOut: bigint;
  minOut: bigint;
  /** Relay's fees in US dollars, when it says. */
  feeUsd: number | null;
  /** Dollars of the destination network's own coin that come with a buy (Relay's gas top-up). */
  coinUsd?: number;
}

export function parseAmount(typed: string, decimals: number): bigint | null {
  const s = typed.replace(/,/g, '').trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  // At most 6 places, and none for a token that has no decimals.
  if (!m || (m[2] ?? '').length > Math.min(decimals, 6)) return null;
  const units = BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

export function formatUnits(units: bigint, decimals: number, maxDp = 2): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, '0').slice(0, maxDp).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** An amount in the source's decimals, as USDC's 6. */
export const toSix = (units: bigint, decimals: number): bigint => (decimals >= 6 ? units / 10n ** BigInt(decimals - 6) : units * 10n ** BigInt(6 - decimals));

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A number, or NaN for anything that is not one (`Number` itself throws on some objects). */
const numeric = (v: unknown): number => (typeof v === 'number' || typeof v === 'string' ? Number(v) : Number.NaN);
const scalar = (v: unknown): string => (typeof v === 'number' || typeof v === 'string' ? String(v) : '');
const lower = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');
const word = (data: string, i: number): string => data.slice(10 + i * 64, 10 + (i + 1) * 64);
const wordAddr = (w: string): string | null => (/^0{24}[0-9a-f]{40}$/.test(w) ? '0x' + w.slice(24) : null);

/** Checks Relay's quote against what was asked. Throws with a plain reason on anything unexpected. */
/** A buy instead of a move: Relay pays this token on this network to this wallet (exact, as Solana addresses are case-sensitive). */
export interface BuyTarget {
  chainId: number;
  currency: string;
  recipient: string;
}
/** The least share of the dollars going in that must arrive as the token, by Relay's own dollar figures. */
export const MIN_BUY_SHARE = 0.9;

/**
 * `spend`: the token that leaves the wallet, when it is not the source's USDC (a sell, owner 2026-12-18). Approvals and transfers are
 * then checked on that token, and a signature step is refused (only USDC can be moved by a signed authorization).
 */
export function checkMove(json: unknown, source: MoveSource, amount: bigint, account: string, buy?: BuyTarget, spend?: string): CheckedMove {
  if (spend) source = { ...source, usdc: spend.toLowerCase(), permit: false };
  const me = account.toLowerCase();
  const bad = (why: string): never => {
    throw new Error(`${why} Nothing was sent.`);
  };
  const o = rec(json) ?? bad('Relay sent an answer Aretia cannot read.');
  const requestId = typeof o.requestId === 'string' && /^0x[0-9a-fA-F]{64}$/.test(o.requestId) ? o.requestId : bad('Relay sent no request id.');
  const details = rec(o.details);
  const out = rec(details?.currencyOut);
  const outCur = rec(out?.currency);
  if (buy) {
    // Solana addresses are exact; Ethereum-style ones are compared without case.
    const same = (a: unknown, b: string): boolean => (buy.chainId === 792703809 ? a === b : lower(a) === b.toLowerCase());
    if (numeric(outCur?.chainId) !== buy.chainId || !same(outCur?.address, buy.currency)) bad('Relay would pay a different token than the one you chose.');
    if (!same(details?.recipient, buy.recipient)) bad('Relay would pay a different wallet than yours.');
    const expected = typeof out?.amount === 'string' && /^\d+$/.test(out.amount) ? BigInt(out.amount) : bad('Relay gave no amount out.');
    const min = typeof out?.minimumAmount === 'string' && /^\d+$/.test(out.minimumAmount) ? BigInt(out.minimumAmount) : expected;
    if (min <= 0n) bad('Relay would pay nothing.');
    const inUsd = numeric(rec(details?.currencyIn)?.amountUsd);
    const outUsd = numeric(out?.amountUsd);
    if (!(inUsd > 0) || !(outUsd >= 0)) bad('Relay gave no dollar value to check the price against.');
    // Some of the amount may arrive as the network's own coin, for selling later. It counts as value only on that network, as that coin.
    const top = rec(details?.currencyGasTopup);
    const topCur = rec(top?.currency);
    const topUsd = numeric(top?.amountUsd);
    const coinUsd = numeric(topCur?.chainId) === buy.chainId && lower(topCur?.address) === '0x0000000000000000000000000000000000000000' && topUsd > 0 && topUsd <= 5 ? topUsd : 0;
    if (outUsd + coinUsd < inUsd * MIN_BUY_SHARE) bad('Too much would be lost on this buy (fees and price impact). Try a larger amount or another token.');
    return { ...checkSteps(o, source, amount, me, bad, requestId), expectedOut: expected, minOut: min, feeUsd: Math.max(0, inUsd - outUsd - coinUsd), coinUsd };
  }
  // Every move lands in the perps balance (owner 2026-12-19).
  const toPerps = true;
  const dest = toPerps ? PERPS_DESTINATION : MOVE_DESTINATION;
  if (numeric(outCur?.chainId) !== dest.chainId || lower(outCur?.address) !== dest.usdc) bad(toPerps ? 'Relay would pay something other than perps USDC.' : 'Relay would pay a different token than USDC.');
  const recipient = lower(details?.recipient);
  if (recipient && recipient !== me) bad('Relay would pay a different wallet than yours.');
  // Perps USDC has 8 decimals; everything here is counted in 6.
  const scale = toPerps ? 100n : 1n;
  const expected = (typeof out?.amount === 'string' && /^\d+$/.test(out.amount) ? BigInt(out.amount) : bad('Relay gave no amount out.')) / scale;
  const min = typeof out?.minimumAmount === 'string' && /^\d+$/.test(out.minimumAmount) ? BigInt(out.minimumAmount) / scale : expected;
  const inSix = toSix(amount, source.decimals);
  const lossAllowed = inSix * (10_000n - MIN_OUT_SHARE_BPS) > SMALL_FEE_ALLOWANCE * 10_000n ? (inSix * (10_000n - MIN_OUT_SHARE_BPS)) / 10_000n : SMALL_FEE_ALLOWANCE;
  if (min <= 0n || min < inSix - lossAllowed) bad('Too little would arrive for this amount (Relay’s fee is too large a share). Try a larger amount.');
  const checked = checkSteps(o, source, amount, me, bad, requestId);
  // The cost is simply what goes in less what arrives (USDC to USDC), which is what the person cares about.
  const gap = toSix(amount, source.decimals) - expected;
  const feeUsd: number | null = gap >= 0n ? Number(gap) / 1e6 : 0;
  return { ...checked, expectedOut: expected, minOut: min, feeUsd };
}

/** The transactions and signatures of a Relay quote, each checked (see the top of this file). */
function checkSteps(o: Record<string, unknown>, source: MoveSource, amount: bigint, me: string, bad: (why: string) => never, requestId: string): { requestId: string; steps: MoveStep[]; gasFree: boolean } {
  const steps = Array.isArray(o.steps) ? o.steps : bad('Relay sent no steps.');
  const out2: MoveStep[] = [];
  for (const s of steps) {
    const step = rec(s) ?? bad('Relay sent a step Aretia cannot read.');
    // Quote v3 may give a step's data directly or inside items[].
    const items = Array.isArray(step.items) ? step.items.map((it) => rec(rec(it)?.data)) : [rec(step.data)];
    if (items.length === 0) bad('Relay sent a step with nothing in it.');
    for (const d0 of items) {
      const d = d0 ?? bad('Relay sent a step Aretia cannot read.');
      if (step.kind === 'signature') {
        if (!source.permit) bad('Relay asked for a signature Aretia does not support here.');
        out2.push({ kind: 'sign', label: 'Sign', ...checkSign(d, source, amount, me, bad) });
        continue;
      }
      if (step.kind !== 'transaction') bad('Relay asked for a step Aretia does not support.');
      const to = lower(d.to);
      const data = typeof d.data === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(d.data) ? d.data.toLowerCase() : bad('Relay sent unreadable transaction data.');
      const value = typeof d.value === 'string' && /^\d+$/.test(d.value) ? BigInt(d.value) : d.value === undefined ? 0n : bad('Relay sent an unreadable amount.');
      if (numeric(d.chainId) !== source.chainId) bad(`Relay asked for a transaction on a network other than ${source.name}.`);
      if (d.from !== undefined && lower(d.from) !== me) bad('Relay asked for a transaction from a different wallet.');
      // Paid in the network's own coin (owner 2026-12-22: ETH and BNB buy too): only to Relay's own contracts, never more than entered.
      const native = source.usdc === '0x0000000000000000000000000000000000000000';
      if (native) {
        if (!RELAY_CONTRACTS.has(to)) bad('Relay asked to call a contract Aretia does not recognise.');
        if (value <= 0n || value > amount) bad('Relay asked to send a different amount than you entered.');
        out2.push({ kind: 'tx', to, data, value: '0x' + value.toString(16), chainId: source.chainId, label: 'Move' });
        continue;
      }
      if (value !== 0n) bad('Relay asked to send native coin with a USDC move.');
      let label = 'Move';
      if (to === source.usdc) {
        const sel = data.slice(0, 10);
        const who = wordAddr(word(data, 0));
        const n = BigInt('0x' + (word(data, 1) || '0'));
        if (sel === '0x095ea7b3' && who === PERMIT2 && source.chainId === 56) {
          // BNB Chain (owner 2026-12-19, free moves): Binance's USDC has no signed transfers, so Relay uses Uniswap's Permit2. Its one-time
          // approval is unlimited, as everywhere; Permit2 itself moves nothing without a fresh signature for each amount (checked below).
          label = 'Approve';
        } else if (sel === '0x095ea7b3') {
          if (!who || !RELAY_CONTRACTS.has(who)) bad('Relay asked to approve a contract Aretia does not recognise.');
          if (n > amount) bad('Relay asked to approve more than you entered.');
          label = 'Approve';
        } else if (sel === '0xa9059cbb') {
          if (who !== RELAY_SOLVER && !(who && RELAY_CONTRACTS.has(who))) bad('Relay asked to send your tokens to an address Aretia does not recognise.');
          if (n > amount) bad('Relay asked to send more than you entered.');
        } else bad('Relay asked for a token call Aretia does not expect.');
      } else if (!RELAY_CONTRACTS.has(to)) bad('Relay asked to call a contract Aretia does not recognise.');
      out2.push({ kind: 'tx', to, data, value: '0x0', chainId: source.chainId, label });
    }
  }
  if (out2.length === 0) bad('Relay sent nothing to sign.');
  return { requestId, steps: out2, gasFree: out2.every((x) => x.kind === 'sign') };
}

const AUTH_TYPES = new Set(['ReceiveWithAuthorization', 'TransferWithAuthorization']);
const DOMAIN_FIELDS: [string, string][] = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address'], ['salt', 'bytes32']];

/**
 * A signature step must be an EIP-3009 authorization on this network's USDC, from this wallet, to a Relay contract or Relay's solver,
 * for no more than the amount entered, and posted to Relay's permit endpoint. Anything else is refused.
 */
function checkSign(d: Record<string, unknown>, source: MoveSource, amount: bigint, me: string, bad: (why: string) => never): MoveSign {
  const sign = rec(d.sign) ?? bad('Relay sent a signature request Aretia cannot read.');
  const post = rec(d.post) ?? bad('Relay sent a signature with nowhere to go.');
  const domain = rec(sign.domain) ?? bad('Relay sent a signature without its token.');
  const types = rec(sign.types) ?? bad('Relay sent a signature without its layout.');
  const message = rec(sign.value) ?? rec(sign.message) ?? bad('Relay sent an empty signature.');
  const primaryType = typeof sign.primaryType === 'string' ? sign.primaryType : bad('Relay sent a signature of no kind.');
  if (sign.signatureKind !== undefined && sign.signatureKind !== 'eip712') bad('Relay asked for a kind of signature Aretia does not support.');
  if (primaryType === 'PermitBatchWitnessTransferFrom' && source.chainId === 56) return checkPermit2(sign, post, domain, types, message, source, amount, bad);
  if (!AUTH_TYPES.has(primaryType)) bad('Relay asked for a signature that is not a USDC authorization.');
  if (lower(domain.verifyingContract) !== source.usdc || numeric(domain.chainId) !== source.chainId) bad(`Relay asked to sign for a token other than USDC on ${source.name}.`);
  if (lower(message.from) !== me) bad('Relay asked to sign for a different wallet.');
  const to = lower(message.to);
  if (to !== RELAY_SOLVER && !RELAY_CONTRACTS.has(to)) bad('Relay asked to authorize an address Aretia does not recognise.');
  const v = typeof message.value === 'string' || typeof message.value === 'number' ? String(message.value) : '';
  if (!/^\d+$/.test(v) || BigInt(v) > amount) bad('Relay asked to authorize more than you entered.');
  const endpoint = typeof post.endpoint === 'string' ? post.endpoint : '';
  if (!/^\/execute\/permits(\/v2)?$/.test(endpoint)) bad('Relay asked to send the signature somewhere unexpected.');
  const body = rec(post.body) ?? bad('Relay sent a signature with nothing to send.');
  const t: Record<string, { name: string; type: string }[]> = {};
  for (const [k, list] of Object.entries(types)) {
    if (!Array.isArray(list)) bad('Relay sent a signature layout Aretia cannot read.');
    t[k] = (list as unknown[]).map((f) => {
      const r = rec(f);
      if (typeof r?.name !== 'string' || typeof r.type !== 'string') bad('Relay sent a signature layout Aretia cannot read.');
      return { name: r!.name as string, type: r!.type as string };
    });
  }
  // Wallets want the domain's own layout spelled out.
  if (!t.EIP712Domain) t.EIP712Domain = DOMAIN_FIELDS.filter(([k]) => domain[k] !== undefined).map(([name, type]) => ({ name, type }));
  if (!t[primaryType]) bad('Relay sent a signature whose layout is missing.');
  return { typed: { domain, types: t, primaryType, message }, post: { endpoint, body } };
}

/** A withdrawal out of perps through Relay, checked: what to sign, what to send on Hyperliquid, and what arrives. */
export interface CheckedWithdraw {
  requestId: string;
  /** The nonce-mapping to sign (EIP-712) and the body Relay's /authorize wants with it. */
  typed: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> };
  authBody: Record<string, unknown>;
  /** The Hyperliquid sendAsset the person signs: perps USDC to Relay's address, with the nonce the mapping names. */
  send: { destination: `0x${string}`; token: string; amount: string; nonce: number };
  expectedOut: bigint;
  minOut: bigint;
}

/**
 * Relay's answer for perps USDC to this wallet's USDC on Arbitrum (owner 2026-12-19: free withdrawals). It must pay Arbitrum USDC to
 * this wallet, lose little, ask for one nonce-mapping signature for this wallet and one Hyperliquid send of exactly the amount, from the
 * main perps balance, with the same nonce. Anything else is refused before anything is signed. `amount` is in 6 decimals.
 */
export function checkWithdraw(json: unknown, amount: bigint, account: string): CheckedWithdraw {
  const me = account.toLowerCase();
  const bad = (why: string): never => {
    throw new Error(`${why} Nothing was sent.`);
  };
  const o = rec(json) ?? bad('Relay sent an answer Aretia cannot read.');
  const details = rec(o.details);
  const out = rec(details?.currencyOut);
  const outCur = rec(out?.currency);
  if (numeric(outCur?.chainId) !== MOVE_DESTINATION.chainId || lower(outCur?.address) !== MOVE_DESTINATION.usdc) bad('Relay would pay something other than USDC on Arbitrum.');
  if (lower(details?.recipient) !== me) bad('Relay would pay a different wallet than yours.');
  const expected = typeof out?.amount === 'string' && /^\d+$/.test(out.amount) ? BigInt(out.amount) : bad('Relay gave no amount out.');
  const min = typeof out?.minimumAmount === 'string' && /^\d+$/.test(out.minimumAmount) ? BigInt(out.minimumAmount) : expected;
  const lossAllowed = amount * (10_000n - MIN_OUT_SHARE_BPS) > SMALL_FEE_ALLOWANCE * 10_000n ? (amount * (10_000n - MIN_OUT_SHARE_BPS)) / 10_000n : SMALL_FEE_ALLOWANCE;
  if (min <= 0n || min < amount - lossAllowed) bad('Too little would arrive for this amount. Try a larger amount.');
  const steps = Array.isArray(o.steps) ? (o.steps as unknown[]).map(rec) : [];
  if (steps.length !== 2 || steps[0]?.kind !== 'signature' || steps[1]?.kind !== 'transaction') bad('Relay asked for steps Aretia does not expect.');
  const item = (st: Record<string, unknown> | null): Record<string, unknown> => {
    const items = Array.isArray(st?.items) ? (st!.items as unknown[]) : [];
    if (items.length !== 1) bad('Relay asked for steps Aretia does not expect.');
    return rec(rec(items[0])?.data) ?? bad('Relay sent a step Aretia cannot read.');
  };
  const requestId = typeof steps[0]?.requestId === 'string' && /^0x[0-9a-fA-F]{64}$/.test(steps[0].requestId as string) ? (steps[0].requestId as string) : bad('Relay sent no request id.');
  // 1. The nonce-mapping.
  const d1 = item(steps[0]);
  const sign = rec(d1.sign) ?? bad('Relay sent a signature request Aretia cannot read.');
  const post = rec(d1.post) ?? bad('Relay sent a signature with nowhere to go.');
  const domain = rec(sign.domain) ?? bad('Relay sent a signature without its domain.');
  const types = rec(sign.types) ?? bad('Relay sent a signature without its layout.');
  const message = rec(sign.value) ?? bad('Relay sent an empty signature.');
  if (sign.primaryType !== 'NonceMapping' || domain.name !== 'RelayNonceMapping') bad('Relay asked for a signature that is not its nonce mapping.');
  if (lower(message.wallet) !== me || lower(message.depositor) !== me) bad('Relay asked to sign for a different wallet.');
  if (post.endpoint !== '/authorize') bad('Relay asked to send the signature somewhere unexpected.');
  const authBody = rec(post.body) ?? bad('Relay sent a signature with nothing to send.');
  if (authBody.type !== 'nonce-mapping' || lower(authBody.wallet) !== me) bad('Relay sent a signature for a different wallet.');
  const t: Record<string, { name: string; type: string }[]> = {};
  for (const [k, list] of Object.entries(types)) {
    if (!Array.isArray(list)) bad('Relay sent a signature layout Aretia cannot read.');
    t[k] = (list as unknown[]).map((f) => {
      const r = rec(f);
      if (typeof r?.name !== 'string' || typeof r.type !== 'string') bad('Relay sent a signature layout Aretia cannot read.');
      return { name: r!.name as string, type: r!.type as string };
    });
  }
  if (!t.EIP712Domain) t.EIP712Domain = DOMAIN_FIELDS.filter(([k]) => domain[k] !== undefined).map(([name, type]) => ({ name, type }));
  if (!t.NonceMapping) bad('Relay sent a signature whose layout is missing.');
  // 2. The Hyperliquid send.
  const action = rec(item(steps[1]).action);
  const prm = rec(action?.parameters);
  if (action?.type !== 'sendAsset' || !prm) bad('Relay asked for a Hyperliquid action other than a send.');
  if (prm!.hyperliquidChain !== 'Mainnet' || prm!.sourceDex !== '' || prm!.destinationDex !== '' || (prm!.fromSubAccount ?? '') !== '') bad('Relay asked to send from somewhere other than your perps balance.');
  const token = typeof prm!.token === 'string' && /^USDC:0x[0-9a-f]{32}$/i.test(prm!.token) ? prm!.token : bad('Relay asked to send a token other than USDC.');
  const destination = typeof prm!.destination === 'string' && /^0x[0-9a-fA-F]{40}$/.test(prm!.destination) ? (prm!.destination.toLowerCase() as `0x${string}`) : bad('Relay gave no address to send to.');
  if (destination === me) bad('Relay asked to send to your own wallet.');
  const sent = typeof prm!.amount === 'string' ? toUnitsSix(prm!.amount) : null;
  if (sent === null || sent !== amount) bad('Relay asked to send a different amount than you entered.');
  const nonce = numeric(prm!.nonce);
  if (!Number.isSafeInteger(nonce) || nonce <= 0 || scalar(message.nonce) !== scalar(prm!.nonce) || scalar(authBody.nonce) !== scalar(prm!.nonce)) bad('Relay sent steps that do not match each other.');
  return { requestId, typed: { domain, types: t, primaryType: 'NonceMapping', message }, authBody, send: { destination, token, amount: prm!.amount as string, nonce }, expectedOut: expected, minOut: min };
}

/** "8.000000" as 6-decimal units, or null. */
function toUnitsSix(s: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(s);
  if (!m) return null;
  const dec = (m[2] ?? '').padEnd(8, '0');
  if (dec.slice(6) !== '00') return null;
  return BigInt(m[1]!) * 1_000_000n + BigInt(dec.slice(0, 6));
}

/** Uniswap's Permit2, the same address on every network. */
export const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';

/**
 * A Permit2 signature on BNB Chain: for Permit2 there, one permission only, for this network's USDC and no more than the amount, spent
 * by a Relay contract, for Relay's solver, every call it makes aimed at a Relay contract, and posted to Relay's permit endpoint.
 */
function checkPermit2(sign: Record<string, unknown>, post: Record<string, unknown>, domain: Record<string, unknown>, types: Record<string, unknown>, message: Record<string, unknown>, source: MoveSource, amount: bigint, bad: (why: string) => never): { typed: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> }; post: { endpoint: string; body: Record<string, unknown> } } {
  if (domain.name !== 'Permit2' || lower(domain.verifyingContract) !== PERMIT2 || numeric(domain.chainId) !== source.chainId) bad('Relay asked to sign for a contract other than Permit2.');
  const permitted = Array.isArray(message.permitted) ? message.permitted.map(rec) : [];
  if (permitted.length !== 1 || lower(permitted[0]?.token) !== source.usdc) bad(`Relay asked to sign for a token other than USDC on ${source.name}.`);
  const v = String(permitted[0]!.amount ?? '');
  if (!/^\d+$/.test(v) || BigInt(v) > amount) bad('Relay asked to authorize more than you entered.');
  if (!RELAY_CONTRACTS.has(lower(message.spender))) bad('Relay asked to authorize an address Aretia does not recognise.');
  const w = rec(message.witness) ?? bad('Relay sent a signature without its details.');
  if (lower(w.relayer) !== RELAY_SOLVER) bad('Relay asked to sign for a relayer Aretia does not recognise.');
  if (String(w.msgValue ?? '0') !== '0') bad('Relay asked to send native coin with a USDC move.');
  const calls = Array.isArray(w.call3Values) ? w.call3Values.map(rec) : [];
  for (const c of calls) if (!c || !RELAY_CONTRACTS.has(lower(c.target)) || String(c.value ?? '0') !== '0') bad('Relay asked to call a contract Aretia does not recognise.');
  const endpoint = typeof post.endpoint === 'string' ? post.endpoint : '';
  if (!/^\/execute\/permits(\/v2)?$/.test(endpoint)) bad('Relay asked to send the signature somewhere unexpected.');
  const body = rec(post.body) ?? bad('Relay sent a signature with nothing to send.');
  const t: Record<string, { name: string; type: string }[]> = {};
  for (const [k, list] of Object.entries(types)) {
    if (!Array.isArray(list)) bad('Relay sent a signature layout Aretia cannot read.');
    t[k] = (list as unknown[]).map((f) => {
      const r = rec(f);
      if (typeof r?.name !== 'string' || typeof r.type !== 'string') bad('Relay sent a signature layout Aretia cannot read.');
      return { name: r!.name as string, type: r!.type as string };
    });
  }
  if (!t.EIP712Domain) t.EIP712Domain = DOMAIN_FIELDS.filter(([k]) => domain[k] !== undefined).map(([name, type]) => ({ name, type }));
  void sign;
  return { typed: { domain, types: t, primaryType: 'PermitBatchWitnessTransferFrom', message }, post: { endpoint, body } };
}

/** What a Relay status means for the sheet: still going, arrived, or given back. */
export function moveState(json: unknown): 'pending' | 'done' | 'refunded' | 'failed' {
  const o = rec(json);
  const s = o?.status;
  if (s === 'success') return 'done';
  if (s === 'refund') return 'refunded';
  if (s === 'failure' && o?.refundFailReason) return 'failed';
  return 'pending';
}
