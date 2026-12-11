/**
 * Perps Funds: "Add USDC from Solana" through Circle CCTP (src/swings/perps/cctpSolana.ts). The connected Solana wallet signs one
 * transaction that burns the USDC on Solana; Circle mints it on HyperEVM and deposits it into this perps account. Only Circle's fee
 * is paid (about $0.25), plus a little SOL: the network fee and the rent of a small record Circle's program keeps.
 * The transaction is built here and the wallet's signed copy is compared with it before it is sent.
 */
import type * as Web3 from '@solana/web3.js';
import { burnInstruction, MIN_SOLANA_CCTP, SOLANA_DOMAIN, solanaMaxFeeFor } from '../swings/perps/cctpSolana.js';
import { CCTP } from '../swings/perps/cctp.js';
import { loadWeb3, rpcCall, waitForConfirmation } from './walletSend';
import { checkSignedTransaction } from './walletSignedCheck';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
const six = (u: bigint, dp = 2): string => {
  const frac = (u % 1_000_000n).toString().padStart(6, '0').slice(0, dp);
  return dp > 0 ? `${u / 1_000_000n}.${frac}` : (u / 1_000_000n).toString();
};
const parseSix = (typed: string): bigint | null => {
  const t = typed.trim();
  if (!/^\d+(\.\d{0,6})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return BigInt(w!) * 1_000_000n + BigInt(f.padEnd(6, '0'));
};
const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
/** SOL the move needs: the network fee and the rent of Circle's message record (about 0.003 SOL), with a little room. */
const SOL_NEEDED_LAMPORTS = 5_000_000;

export interface CctpSolanaPanelOptions {
  /** The perps account the USDC goes to. */
  account: string;
  owner: string;
  balance: bigint | null;
  onArrived(): void;
}

/** Aretia's fee payer, when gas-free deposits are switched on (api/_sponsor.ts); null otherwise. */
async function sponsorPayer(): Promise<string | null> {
  try {
    const r = await fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'terms' }) });
    if (!r.ok) return null;
    const j = (await r.json()) as { payer?: string };
    return typeof j.payer === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(j.payer) ? j.payer : null;
  } catch {
    return null;
  }
}

/** `sponsor`: Aretia's fee payer pays the network fee and the record's rent (a gas-free deposit); the person still signs the burn. */
async function burnAndSend(owner: string, account: string, amount: bigint, maxFee: bigint, sponsor: string | null = null): Promise<string> {
  const web3 = await loadWeb3();
  const ctx = window.AretiaWallet?.getWalletContextState() as { signTransaction?: (tx: Web3.VersionedTransaction) => Promise<Web3.VersionedTransaction> } | undefined;
  if (!ctx?.signTransaction) throw new Error('The connected Solana wallet cannot sign from this page.');
  const person = new web3.PublicKey(owner);
  const payer = sponsor ? new web3.PublicKey(sponsor) : person;
  const event = web3.Keypair.generate();
  const { value } = await rpcCall<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const ix = burnInstruction(web3, person, event.publicKey, account, amount, maxFee, payer);
  const planned = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: payer, recentBlockhash: value.blockhash, instructions: [ix] }).compileToV0Message());
  // The record's key signs first; the wallet adds the person's signature.
  planned.sign([event]);
  const signed = await ctx.signTransaction(planned);
  const checked = checkSignedTransaction(web3, planned, signed);
  if (!checked.ok) throw new Error(`The wallet returned a different transaction from the one shown (${checked.reason}). Nothing was sent.`);
  // A wallet that rebuilt the transaction may have dropped the record's signature: add it again.
  signed.sign([event]);
  if (!sponsor) return rpcCall<string>('sendTransaction', [toBase64(signed.serialize()), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
  // Aretia checks it, adds the fee payer's signature and sends it.
  const res = await fetch('/api/sponsor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'cctp', tx: toBase64(signed.serialize()) }) });
  const j = (await res.json().catch(() => null)) as { signature?: string; message?: string } | null;
  if (!res.ok || !j?.signature) throw new Error(j?.message ?? 'Aretia could not send the deposit. Try again shortly.');
  return j.signature;
}

/** Circle's status for the burn: 'complete' once it is attested (the deposit into perps follows within moments). */
async function circleStatus(signature: string): Promise<string | null> {
  try {
    const r = await fetch(`${CCTP.mainnet.iris}/v2/messages/${SOLANA_DOMAIN}?transactionHash=${encodeURIComponent(signature)}`, { headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const j = (await r.json()) as { messages?: { status?: string }[] };
    return j.messages?.[0]?.status ?? null;
  } catch {
    return null;
  }
}

export function cctpSolanaPanel(o: CctpSolanaPanelOptions): HTMLElement {
  const wrap = el('div', 'wpp-funds__swap');
  // One large dollar amount in the middle, how much is on Solana with Max under it, and one button: nothing else to read.
  const amountWrap = el('label', 'wpp-funds__amount wpp-funds__sol-amount');
  const input = el('input', 'wapp__input');
  input.inputMode = 'decimal';
  input.placeholder = '0';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'USDC to add from Solana');
  const maxBtn = el('button', 'wpp-tk__chip', 'Max');
  maxBtn.type = 'button';
  amountWrap.append(el('span', 'wpp-tk__cur', '$'), input);
  const have = el('div', 'wpp-funds__sol-have');
  have.append(el('span', '', o.balance === null ? 'Your Solana balance could not be read' : `$${Number(six(o.balance)).toFixed(2)} available on Solana`), maxBtn);
  const out = el('p', 'wpp-funds__swap-out');
  const go = el('button', 'wpp-tk__go is-funds-go');
  go.type = 'button';
  const note = el('p', 'wpp-tk__status');
  note.setAttribute('role', 'status');
  let fee: bigint | null = null;
  let lamports: number | null = null;
  /** Aretia's fee payer when gas-free deposits are on: used when this wallet has too little SOL. */
  let sponsor: string | null = null;
  void sponsorPayer().then((p) => {
    sponsor = p;
    refresh();
  });
  let moving = false;
  void solanaMaxFeeFor(10_000_000n).then((f) => {
    fee = f.maxFee;
    refresh();
  });
  // The SOL for the network fee is read again every few seconds while the panel is open, so adding SOL clears the message by itself.
  const readSol = (): void =>
    void rpcCall<{ value: number }>('getBalance', [o.owner, { commitment: 'confirmed' }])
      .then((b) => (lamports = b.value))
      .catch(() => undefined)
      .finally(refresh);
  readSol();
  const solTimer = window.setInterval(() => {
    if (!wrap.isConnected) return window.clearInterval(solTimer);
    if (lamports !== null && lamports < SOL_NEEDED_LAMPORTS) readSol();
  }, 5000);

  function refresh(): void {
    const amount = parseSix(input.value);
    let why: string | null = null;
    if (input.value.trim()) {
      if (amount === null || amount === 0n) why = 'Enter an amount.';
      else if (o.balance !== null && amount > o.balance) why = `You have ${six(o.balance)} USDC on Solana.`;
      else if (amount < MIN_SOLANA_CCTP) why = 'Add at least 1 USDC.';
    }
    const gasFree = lamports !== null && lamports < SOL_NEEDED_LAMPORTS && sponsor !== null;
    if (!why && !gasFree && lamports !== null && lamports < SOL_NEEDED_LAMPORTS) why = 'Add about $1 of SOL to your wallet to cover the network fee.';
    out.textContent = why ?? (amount && fee !== null ? `You get about $${Number(six(amount > fee ? amount - fee : 0n)).toFixed(2)}${gasFree ? ' · no SOL needed, Aretia pays the network fee' : ''}` : '');
    out.classList.toggle('is-bad', !!why);
    go.textContent = moving ? 'Adding…' : amount && !why ? `Add $${Number(six(amount)).toFixed(2)}` : 'Add funds';
    go.disabled = moving || !!why || !amount || fee === null;
  }
  input.addEventListener('input', refresh);
  maxBtn.addEventListener('click', () => {
    if (o.balance) input.value = (Math.floor(Number(six(o.balance, 6)) * 100) / 100).toFixed(2);
    refresh();
  });
  go.addEventListener('click', () => {
    const amount = parseSix(input.value);
    if (!amount || moving) return;
    moving = true;
    refresh();
    void (async (): Promise<void> => {
      // Circle's fee for this exact amount, read again just before signing.
      const { maxFee } = await solanaMaxFeeFor(amount);
      if (maxFee >= amount) throw new Error('The amount is too small for the transfer fee.');
      note.textContent = 'Confirm in your Solana wallet…';
      const useSponsor = lamports !== null && lamports < SOL_NEEDED_LAMPORTS ? sponsor : null;
      const sig = await burnAndSend(o.owner, o.account, amount, maxFee, useSponsor);
      note.textContent = 'Waiting for Solana to confirm…';
      if ((await waitForConfirmation(sig)) === 'failed') throw new Error('The Solana transaction failed. Nothing was moved.');
      note.textContent = 'On its way. Usually under a minute…';
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        if ((await circleStatus(sig)) === 'complete') {
          await new Promise((r) => setTimeout(r, 8000));
          note.textContent = 'Done. Your funds are ready to trade.';
          o.onArrived();
          return;
        }
      }
      note.textContent = 'Still on its way. It will show in your balance shortly.';
    })()
      .catch((e: unknown) => {
        const m = e instanceof Error ? e.message : String(e ?? '');
        note.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled in your wallet. Nothing was moved.' : `Not moved: ${m.slice(0, 200)}`;
      })
      .finally(() => {
        moving = false;
        refresh();
      });
  });
  refresh();
  wrap.classList.add('wpp-funds__sol');
  wrap.append(amountWrap, have, out, go, note);
  return wrap;
}
