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
}

export const MOVE_SOURCES: readonly MoveSource[] = [
  { chainId: 56, name: 'BNB Chain', usdc: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18, rpc: 'https://bsc-dataseed.binance.org', explorer: 'https://bscscan.com/tx/', native: 'BNB' },
  { chainId: 1, name: 'Ethereum', usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6, rpc: 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io/tx/', native: 'ETH' },
  { chainId: 8453, name: 'Base', usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6, rpc: 'https://mainnet.base.org', explorer: 'https://basescan.org/tx/', native: 'ETH' },
  { chainId: 137, name: 'Polygon', usdc: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6, rpc: 'https://polygon-rpc.com', explorer: 'https://polygonscan.com/tx/', native: 'POL' },
];

export const MOVE_DESTINATION = { chainId: 42161, usdc: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' } as const;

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
]);
/** Relay's solver, which a plain USDC transfer may pay (Relay's "deposit" by transfer). */
export const RELAY_SOLVER = '0xf70da97812cb96acdf810712aa562db8dfa3dbef';
/** The least that must arrive, as a share of what goes in, for a USDC-to-USDC move. */
export const MIN_OUT_SHARE_BPS = 9_500n;

export interface MoveTx {
  to: string;
  data: string;
  value: string;
  chainId: number;
}
export interface CheckedMove {
  requestId: string;
  /** In order: approvals first if any, then the deposit. */
  txs: (MoveTx & { label: string })[];
  /** USDC that arrives (6 decimals): expected and guaranteed least. */
  expectedOut: bigint;
  minOut: bigint;
  /** Relay's fees in US dollars, when it says. */
  feeUsd: number | null;
}

export function parseAmount(typed: string, decimals: number): bigint | null {
  const s = typed.replace(/,/g, '').trim();
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${Math.min(decimals, 6)}}))?$`).exec(s);
  if (!m) return null;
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
const lower = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');
const word = (data: string, i: number): string => data.slice(10 + i * 64, 10 + (i + 1) * 64);
const wordAddr = (w: string): string | null => (/^0{24}[0-9a-f]{40}$/.test(w) ? '0x' + w.slice(24) : null);

/** Checks Relay's quote against what was asked. Throws with a plain reason on anything unexpected. */
export function checkMove(json: unknown, source: MoveSource, amount: bigint, account: string): CheckedMove {
  const me = account.toLowerCase();
  const bad = (why: string): never => {
    throw new Error(`${why} Nothing was sent.`);
  };
  const o = rec(json) ?? bad('Relay sent an answer Aretia cannot read.');
  const requestId = typeof o.requestId === 'string' && /^0x[0-9a-fA-F]{64}$/.test(o.requestId) ? o.requestId : bad('Relay sent no request id.');
  const details = rec(o.details);
  const out = rec(details?.currencyOut);
  const outCur = rec(out?.currency);
  if (Number(outCur?.chainId) !== MOVE_DESTINATION.chainId || lower(outCur?.address) !== MOVE_DESTINATION.usdc) bad('Relay would pay a different token than USDC.');
  const recipient = lower(details?.recipient);
  if (recipient && recipient !== me) bad('Relay would pay a different wallet than yours.');
  const expected = typeof out?.amount === 'string' && /^\d+$/.test(out.amount) ? BigInt(out.amount) : bad('Relay gave no amount out.');
  const min = typeof out?.minimumAmount === 'string' && /^\d+$/.test(out.minimumAmount) ? BigInt(out.minimumAmount) : expected;
  if (min * 10_000n < toSix(amount, source.decimals) * MIN_OUT_SHARE_BPS) bad('Too little would arrive for this amount (Relay’s fee is too large a share). Try a larger amount.');

  const steps = Array.isArray(o.steps) ? o.steps : bad('Relay sent no steps.');
  const txs: CheckedMove['txs'] = [];
  for (const s of steps) {
    const step = rec(s) ?? bad('Relay sent a step Aretia cannot read.');
    if (step.kind !== 'transaction') bad('Relay asked for a signature Aretia does not support here.');
    const items = Array.isArray(step.items) ? step.items : bad('Relay sent a step with nothing in it.');
    for (const it of items) {
      const d = rec(rec(it)?.data) ?? bad('Relay sent a transaction Aretia cannot read.');
      const to = lower(d.to);
      const data = typeof d.data === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(d.data) ? d.data.toLowerCase() : bad('Relay sent unreadable transaction data.');
      const value = typeof d.value === 'string' && /^\d+$/.test(d.value) ? BigInt(d.value) : d.value === undefined ? 0n : bad('Relay sent an unreadable amount.');
      if (Number(d.chainId) !== source.chainId) bad(`Relay asked for a transaction on a network other than ${source.name}.`);
      if (d.from !== undefined && lower(d.from) !== me) bad('Relay asked for a transaction from a different wallet.');
      if (value !== 0n) bad('Relay asked to send native coin with a USDC move.');
      let label = 'Move';
      if (to === source.usdc) {
        const sel = data.slice(0, 10);
        const who = wordAddr(word(data, 0));
        const n = BigInt('0x' + (word(data, 1) || '0'));
        if (sel === '0x095ea7b3') {
          if (!who || !RELAY_CONTRACTS.has(who)) bad('Relay asked to approve a contract Aretia does not recognise.');
          if (n > amount) bad('Relay asked to approve more than you entered.');
          label = 'Approve';
        } else if (sel === '0xa9059cbb') {
          if (who !== RELAY_SOLVER && !(who && RELAY_CONTRACTS.has(who))) bad('Relay asked to send your USDC to an address Aretia does not recognise.');
          if (n > amount) bad('Relay asked to send more than you entered.');
        } else bad('Relay asked for a USDC call Aretia does not expect.');
      } else if (!RELAY_CONTRACTS.has(to)) bad('Relay asked to call a contract Aretia does not recognise.');
      txs.push({ to, data, value: '0x0', chainId: source.chainId, label });
    }
  }
  if (txs.length === 0) bad('Relay sent nothing to sign.');
  const fees = rec(o.fees);
  let feeUsd: number | null = null;
  for (const k of ['swap', 'execution', 'platform', 'app', 'relayer', 'gas']) {
    const usd = Number(rec(fees?.[k])?.usd ?? rec(fees?.[k])?.amountUsd);
    if (Number.isFinite(usd)) feeUsd = (feeUsd ?? 0) + usd;
  }
  return { requestId, txs, expectedOut: expected, minOut: min, feeUsd };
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
