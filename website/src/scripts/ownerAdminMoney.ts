/**
 * The owner page's "Move revenue" card: convert revenue held at the Aretia fee wallets into USDC or USDT, and send any of it out.
 *
 * Nothing here holds a key. Every action is prepared on this page (a send) or by /api/owner-convert (a swap, Aretia's own router),
 * shown to the owner for review, and only then handed to the owner's own wallet, which shows it again and signs. The wallet must be
 * the fee wallet itself: any other connected account is refused before anything is prepared.
 *
 * Wallets: Solana uses Phantom (in a browser, the Phantom extension or Phantom's own browser; in the Aretia Admin app, a hand-off to
 * the Phantom app). Ethereum, BNB and Polygon use the browser wallet (MetaMask); in the Admin app there is none, so the card offers
 * to open this page in MetaMask's browser instead.
 */
import type * as Web3 from '@solana/web3.js';
import { checkSignedTransaction } from './walletSignedCheck';
import { loadWeb3, planSend, rpcCall, waitForConfirmation } from './walletSend';
import { buildEvmTransfer, checkEvmRecipient, waitForEvmReceipt } from './walletEvmSend';
import { publicRead } from '../swings/chains/evmSession.js';
import { toSmallestUnit } from './walletTools';

/** The amount in the smallest unit, or null when it is not a plain number above zero. */
export function rawAmount(text: string, decimals: number): bigint | null {
  const s = toSmallestUnit(text.trim(), decimals);
  return s !== null && BigInt(s) > 0n ? BigInt(s) : null;
}
import { isNativeApp } from '../lib/nativeApp';
import { deeplinkWallet, deeplinksReady } from './walletDeeplink';

export const SOLANA_FEE_WALLET = '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2';
export const EVM_FEE_ADDRESS = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

type ChainKey = 'solana' | 'ethereum' | 'bnb' | 'polygon';
export interface MoveToken { chain: ChainKey; chainName: string; symbol: string; /** Mint or contract; null for the native coin. */ address: string | null; decimals: number; chainId?: number }

/** Every token the owner page reads at the fee wallets, with what a transaction needs. Matches readHoldings in api/_adminStats.ts. */
export const MOVE_TOKENS: readonly MoveToken[] = [
  { chain: 'solana', chainName: 'Solana', symbol: 'SOL', address: null, decimals: 9 },
  { chain: 'solana', chainName: 'Solana', symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  { chain: 'solana', chainName: 'Solana', symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
  { chain: 'ethereum', chainName: 'Ethereum', symbol: 'ETH', address: null, decimals: 18, chainId: 1 },
  { chain: 'ethereum', chainName: 'Ethereum', symbol: 'USDC', address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6, chainId: 1 },
  { chain: 'ethereum', chainName: 'Ethereum', symbol: 'USDT', address: '0xdac17f958d2ee523a2206206994597c13d831ec7', decimals: 6, chainId: 1 },
  { chain: 'bnb', chainName: 'BNB Chain', symbol: 'BNB', address: null, decimals: 18, chainId: 56 },
  { chain: 'bnb', chainName: 'BNB Chain', symbol: 'USDC', address: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18, chainId: 56 },
  { chain: 'bnb', chainName: 'BNB Chain', symbol: 'USDT', address: '0x55d398326f99059ff775485246999027b3197955', decimals: 18, chainId: 56 },
  { chain: 'polygon', chainName: 'Polygon', symbol: 'POL', address: null, decimals: 18, chainId: 137 },
  { chain: 'polygon', chainName: 'Polygon', symbol: 'USDC', address: '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', decimals: 6, chainId: 137 },
  { chain: 'polygon', chainName: 'Polygon', symbol: 'USDT', address: '0xc2132d05d31c914a87c6611c10748aeb04b58e8f', decimals: 6, chainId: 137 },
];

export const findToken = (chainName: string, symbol: string): MoveToken | undefined => MOVE_TOKENS.find((t) => t.chainName === chainName && t.symbol === symbol);
/** What a token can be converted into on its own chain: the stablecoins other than itself. */
export const convertTargets = (t: MoveToken): MoveToken[] => MOVE_TOKENS.filter((x) => x.chain === t.chain && (x.symbol === 'USDC' || x.symbol === 'USDT') && x.symbol !== t.symbol);
/** The router's name for a token: the mint or contract, the wrapped-SOL mint for SOL, 0xeeee… for an EVM native coin. */
export const routerRef = (t: MoveToken): string => t.address ?? (t.chain === 'solana' ? SOL_MINT : NATIVE);

const short = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
const explorer = (t: MoveToken, tx: string): string =>
  t.chain === 'solana' ? `https://solscan.io/tx/${tx}` : t.chain === 'ethereum' ? `https://etherscan.io/tx/${tx}` : t.chain === 'bnb' ? `https://bscscan.com/tx/${tx}` : `https://polygonscan.com/tx/${tx}`;

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- wallets

interface PhantomSol {
  connect(): Promise<{ publicKey: { toString(): string } }>;
  signTransaction<T>(tx: T): Promise<T>;
}

/** The Solana fee wallet, connected: signs a transaction and returns it signed. Refuses any other account. */
async function solanaFeeSigner(): Promise<<T extends Web3.Transaction | Web3.VersionedTransaction>(tx: T) => Promise<T>> {
  const web3 = await loadWeb3();
  if (isNativeApp() && deeplinksReady()) {
    const w = deeplinkWallet('phantom');
    const acct = (await w.features['standard:connect'].connect()).accounts[0];
    if (acct?.address !== SOLANA_FEE_WALLET) throw new Error(`Phantom is connected to ${acct ? short(acct.address) : 'no account'}. Switch Phantom to the fee wallet ${short(SOLANA_FEE_WALLET)}, then try again.`);
    return async (tx) => {
      const bytes = tx instanceof web3.VersionedTransaction ? tx.serialize() : (tx as Web3.Transaction).serialize({ requireAllSignatures: false, verifySignatures: false });
      const [out] = await w.features['solana:signTransaction'].signTransaction({ account: acct, transaction: bytes });
      const signed = out!.signedTransaction;
      return (tx instanceof web3.VersionedTransaction ? web3.VersionedTransaction.deserialize(signed) : web3.Transaction.from(signed)) as typeof tx;
    };
  }
  const win = window as unknown as { phantom?: { solana?: PhantomSol }; solana?: PhantomSol };
  const sol = win.phantom?.solana ?? win.solana;
  if (!sol) throw new Error('No Solana wallet was found. Open this page in Phantom (or with the Phantom extension).');
  const address = (await sol.connect()).publicKey.toString();
  if (address !== SOLANA_FEE_WALLET) throw new Error(`The wallet is connected to ${short(address)}. Switch it to the fee wallet ${short(SOLANA_FEE_WALLET)}, then try again.`);
  return (tx) => sol.signTransaction(tx);
}

interface Eth { request(a: { method: string; params?: unknown[] }): Promise<unknown> }

/** The EVM fee address in the browser wallet, on the token's network. Refuses any other account. */
async function evmFeeWallet(t: MoveToken): Promise<Eth> {
  const eth = (window as unknown as { ethereum?: Eth }).ethereum;
  if (!eth) throw new Error(isNativeApp() ? 'Open this page in MetaMask to move Ethereum, BNB or Polygon funds (button below).' : 'No Ethereum-style wallet was found in this browser.');
  const [account] = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
  if (account?.toLowerCase() !== EVM_FEE_ADDRESS) throw new Error(`The wallet is on ${account ? short(account) : 'no account'}. Switch it to the fee address ${short(EVM_FEE_ADDRESS)}, then try again.`);
  const want = '0x' + t.chainId!.toString(16);
  if ((await eth.request({ method: 'eth_chainId' })) !== want) await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] });
  return eth;
}

async function evmSend(t: MoveToken, eth: Eth, tx: { to: string; data?: string; value?: string }): Promise<string> {
  const hash = (await eth.request({ method: 'eth_sendTransaction', params: [{ from: EVM_FEE_ADDRESS, to: tx.to, data: tx.data, value: tx.value, chainId: '0x' + t.chainId!.toString(16) }] })) as string;
  const result = await waitForEvmReceipt(publicRead(t.chain as Exclude<ChainKey, 'solana'>), hash);
  if (result === 'failed') throw new Error(`The transaction failed on chain: ${explorer(t, hash)}`);
  return hash;
}

// ---------------------------------------------------------------- convert

export interface ConvertQuote { expectedOut: string; minOut: string; priceImpactBps: number | null; transaction: Record<string, unknown>; route: { venue: string }[] }

async function quoteConvert(token: () => string, from: MoveToken, to: MoveToken, amountRaw: bigint): Promise<ConvertQuote> {
  const res = await fetch('/api/owner-convert', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
    body: JSON.stringify({ chain: from.chain, from: routerRef(from), to: routerRef(to), amount: amountRaw.toString(), taker: from.chain === 'solana' ? SOLANA_FEE_WALLET : EVM_FEE_ADDRESS, slippageBps: '100' }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<ConvertQuote> & { message?: string };
  if (res.status === 404) throw new Error('Your sign-in has ended. Sign in again with the owner wallet.');
  if (!res.ok || !body.transaction) throw new Error(body.message ?? 'No route was found for this conversion right now.');
  return body as ConvertQuote;
}

async function runConvert(from: MoveToken, q: ConvertQuote): Promise<string> {
  if (from.chain === 'solana') {
    const web3 = await loadWeb3();
    const sign = await solanaFeeSigner();
    const tx = web3.VersionedTransaction.deserialize(unb64(String(q.transaction.data)));
    const signed = await sign(tx);
    const sig = await rpcCall<string>('sendTransaction', [b64(signed.serialize()), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
    if ((await waitForConfirmation(sig)) === 'failed') throw new Error(`The swap failed on chain: ${explorer(from, sig)}`);
    return sig;
  }
  const eth = await evmFeeWallet(from);
  let last = '';
  // In order: the token approval, Permit2's approval of the router, then the swap. Each is its own step in the wallet.
  for (const step of [q.transaction.approval, q.transaction.permit2, q.transaction.swap]) {
    if (step && typeof step === 'object') last = await evmSend(from, eth, step as { to: string; data?: string; value?: string });
  }
  return last;
}

// ---------------------------------------------------------------- send

async function runSend(t: MoveToken, to: string, amountText: string): Promise<string> {
  if (t.chain === 'solana') {
    const web3 = await loadWeb3();
    const plan = await planSend({ from: SOLANA_FEE_WALLET, to, mint: t.address, symbol: t.symbol, amountText });
    if (plan.blockers.length || !plan.transaction) throw new Error(plan.blockers.join(' ') || 'This transfer did not pass its checks.');
    const sign = await solanaFeeSigner();
    const signed = await sign(plan.transaction);
    const checked = checkSignedTransaction(web3, plan.transaction, signed);
    if (!checked.ok) throw new Error(`The wallet returned a different transaction (${checked.reason}). Nothing was sent.`);
    const sig = await rpcCall<string>('sendTransaction', [b64(signed.serialize()), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
    if ((await waitForConfirmation(sig)) === 'failed') throw new Error(`The transfer failed on chain: ${explorer(t, sig)}`);
    return sig;
  }
  const check = checkEvmRecipient(to, EVM_FEE_ADDRESS);
  if (check.address === null) throw new Error(check.problem);
  const eth = await evmFeeWallet(t);
  const tx = buildEvmTransfer({ from: EVM_FEE_ADDRESS, to: check.address, token: t.address, amountRaw: rawAmount(amountText, t.decimals) ?? 0n });
  return evmSend(t, eth, tx);
}

// ---------------------------------------------------------------- the card

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const btn = (label: string, cls = 'oa-btn'): HTMLButtonElement => {
  const b = el('button', label, cls);
  b.type = 'button';
  return b;
};
const fmt = (raw: string, decimals: number): string => (Number(BigInt(raw)) / 10 ** decimals).toLocaleString('en-US', { maximumFractionDigits: 6 });

export interface HeldRow { chain: string; asset: string; amount: number | null; usd: number | null }

/** The "Move revenue" card: one row per token held, each with Convert and Send. `token` gives the owner's current session token. */
export function moveSection(holdings: HeldRow[], token: () => string, onDone: () => void): HTMLElement {
  const card = el('section', undefined, 'oa-card oa-card--wide oa-move');
  card.append(el('h2', 'Move revenue'), el('p', 'Convert what the fee wallets hold into USDC or USDT, or send it out. Each step is shown here first, then your own wallet (the fee wallet) asks you to approve it. Nothing moves without that.', 'oa-note'));
  if (isNativeApp()) {
    const mm = el('a', 'Open in MetaMask for Ethereum, BNB and Polygon', 'oa-btn');
    mm.href = 'https://metamask.app.link/dapp/aretiafinance.com/owner-admin#revenue';
    mm.target = '_blank';
    mm.rel = 'noopener';
    card.append(mm);
  }
  const list = el('ul', undefined, 'oa-move-list');
  const rows = holdings.filter((h) => findToken(h.chain, h.asset));
  if (!rows.length) card.append(el('p', 'The balances could not be read, so there is nothing to move yet.', 'oa-empty'));
  for (const h of rows) {
    const t = findToken(h.chain, h.asset)!;
    const li = el('li');
    const head = el('div', undefined, 'oa-move-head');
    const name = el('span', undefined, 'oa-src-name');
    name.append(el('strong', `${h.amount === null ? '?' : h.amount.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${t.symbol}`), el('span', `${t.chainName}${h.usd !== null ? ` · $${h.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : ''}`, 'oa-src-where'));
    const actions = el('span', undefined, 'oa-move-actions');
    const targets = convertTargets(t);
    const conv = btn('Convert');
    const send = btn('Send');
    if (targets.length) actions.append(conv);
    actions.append(send);
    head.append(name, actions);
    const panel = el('div', undefined, 'oa-move-panel');
    panel.hidden = true;
    li.append(head, panel);
    list.append(li);
    const open = (kind: 'convert' | 'send'): void => {
      panel.hidden = false;
      panel.replaceChildren(kind === 'convert' ? convertForm(t, h.amount, token, onDone) : sendForm(t, h.amount, onDone));
    };
    conv.addEventListener('click', () => open('convert'));
    send.addEventListener('click', () => open('send'));
  }
  card.append(list);
  return card;
}

function amountField(t: MoveToken, max: number | null): { box: HTMLElement; input: HTMLInputElement } {
  const box = el('label', undefined, 'oa-field');
  box.append(el('span', `Amount (${t.symbol})`));
  const row = el('span', undefined, 'oa-field-row');
  const input = el('input');
  input.inputMode = 'decimal';
  input.placeholder = '0.00';
  row.append(input);
  if (max !== null && max > 0) {
    const all = btn('Max', 'oa-btn oa-btn--small');
    // Keep a little SOL / native coin for network fees.
    all.addEventListener('click', () => (input.value = String(t.address === null ? Math.max(0, max - (t.chain === 'solana' ? 0.01 : 0.002)) : max)));
    row.append(all);
  }
  box.append(row);
  return { box, input };
}

function statusLine(): { p: HTMLElement; say(m: string, bad?: boolean): void; link(text: string, href: string): void } {
  const p = el('p', '', 'oa-status');
  return {
    p,
    say: (m, bad = false) => {
      p.textContent = m;
      p.classList.toggle('is-bad', bad);
    },
    link: (text, href) => {
      const a = el('a', text);
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      p.replaceChildren(a);
      p.classList.remove('is-bad');
    },
  };
}

function convertForm(t: MoveToken, max: number | null, token: () => string, onDone: () => void): HTMLElement {
  const f = el('div', undefined, 'oa-move-form');
  const { box, input } = amountField(t, max);
  const pick = el('select');
  for (const x of convertTargets(t)) pick.append(new Option(`Into ${x.symbol}`, x.symbol));
  const go = btn('See the price', 'oa-btn oa-btn--primary');
  const st = statusLine();
  const review = el('div', undefined, 'oa-review');
  f.append(box, pick, go, review, st.p);
  go.addEventListener('click', async () => {
    const to = convertTargets(t).find((x) => x.symbol === pick.value)!;
    const raw = rawAmount(input.value, t.decimals);
    if (raw === null) {
      st.say('Type an amount above zero.', true);
      return;
    }
    go.disabled = true;
    st.say('Finding the best price…');
    review.replaceChildren();
    try {
      const q = await quoteConvert(token, t, to, raw);
      st.say('');
      const impact = q.priceImpactBps === null ? '' : ` · price impact ${(q.priceImpactBps / 100).toFixed(2)}%`;
      review.append(
        el('p', `You convert ${input.value.trim()} ${t.symbol} on ${t.chainName}`, 'oa-review-line'),
        el('p', `You get about ${fmt(q.expectedOut, to.decimals)} ${to.symbol}`, 'oa-review-big'),
        el('p', `At least ${fmt(q.minOut, to.decimals)} ${to.symbol} or it does not happen${impact}. Route: ${q.route.map((r) => r.venue).join(', ') || 'Aretia router'}.`, 'oa-note'),
      );
      if (q.priceImpactBps !== null && q.priceImpactBps > 300) review.append(el('p', 'The price impact is high: you would lose more than 3% to the trade itself. Try a smaller amount.', 'oa-flag'));
      const yes = btn(`Approve in ${t.chain === 'solana' ? 'Phantom' : 'your wallet'}`, 'oa-btn oa-btn--primary');
      review.append(yes);
      yes.addEventListener('click', async () => {
        yes.disabled = true;
        st.say(t.chain === 'solana' ? 'Approve the swap in Phantom…' : 'Approve each step in your wallet…');
        try {
          const tx = await runConvert(t, q);
          st.link('Converted. See the transaction', explorer(t, tx));
          onDone();
        } catch (e) {
          st.say(e instanceof Error ? e.message : 'The conversion did not go through.', true);
          yes.disabled = false;
        }
      });
    } catch (e) {
      st.say(e instanceof Error ? e.message : 'No price right now.', true);
    }
    go.disabled = false;
  });
  return f;
}

function sendForm(t: MoveToken, max: number | null, onDone: () => void): HTMLElement {
  const f = el('div', undefined, 'oa-move-form');
  const { box, input } = amountField(t, max);
  const toBox = el('label', undefined, 'oa-field');
  toBox.append(el('span', `To (${t.chain === 'solana' ? 'Solana' : t.chainName} address)`));
  const to = el('input');
  to.placeholder = t.chain === 'solana' ? 'Solana address' : '0x…';
  to.autocomplete = 'off';
  to.spellcheck = false;
  toBox.append(to);
  const go = btn('Review', 'oa-btn oa-btn--primary');
  const st = statusLine();
  const review = el('div', undefined, 'oa-review');
  f.append(box, toBox, go, review, st.p);
  go.addEventListener('click', () => {
    const amount = input.value.trim();
    const dest = to.value.trim();
    if (rawAmount(amount, t.decimals) === null) {
      st.say('Type an amount above zero.', true);
      return;
    }
    if (!dest) {
      st.say('Paste the address to send to.', true);
      return;
    }
    st.say('');
    review.replaceChildren(
      el('p', 'You send', 'oa-review-line'),
      el('p', `${amount} ${t.symbol} on ${t.chainName}`, 'oa-review-big'),
      el('p', `to ${dest}`, 'oa-review-addr'),
      el('p', 'Check the address character by character. A transfer cannot be undone.', 'oa-flag'),
    );
    const yes = btn(`Send with ${t.chain === 'solana' ? 'Phantom' : 'your wallet'}`, 'oa-btn oa-btn--primary');
    review.append(yes);
    yes.addEventListener('click', async () => {
      yes.disabled = true;
      st.say('Approve the transfer in your wallet…');
      try {
        const tx = await runSend(t, dest, amount);
        st.link('Sent. See the transaction', explorer(t, tx));
        onDone();
      } catch (e) {
        st.say(e instanceof Error ? e.message : 'The transfer did not go through.', true);
        yes.disabled = false;
      }
    });
  });
  return f;
}
