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

async function burnAndSend(owner: string, account: string, amount: bigint, maxFee: bigint): Promise<string> {
  const web3 = await loadWeb3();
  const ctx = window.AretiaWallet?.getWalletContextState() as { signTransaction?: (tx: Web3.VersionedTransaction) => Promise<Web3.VersionedTransaction> } | undefined;
  if (!ctx?.signTransaction) throw new Error('The connected Solana wallet cannot sign from this page.');
  const payer = new web3.PublicKey(owner);
  const event = web3.Keypair.generate();
  const { value } = await rpcCall<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const ix = burnInstruction(web3, payer, event.publicKey, account, amount, maxFee);
  const planned = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: payer, recentBlockhash: value.blockhash, instructions: [ix] }).compileToV0Message());
  // The record's key signs first; the wallet adds the person's signature.
  planned.sign([event]);
  const signed = await ctx.signTransaction(planned);
  const checked = checkSignedTransaction(web3, planned, signed);
  if (!checked.ok) throw new Error(`The wallet returned a different transaction from the one shown (${checked.reason}). Nothing was sent.`);
  // A wallet that rebuilt the transaction may have dropped the record's signature: add it again.
  signed.sign([event]);
  return rpcCall<string>('sendTransaction', [toBase64(signed.serialize()), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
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
  const amountWrap = el('label', 'wpp-funds__swap-amount');
  const input = el('input', 'wapp__input');
  input.inputMode = 'decimal';
  input.placeholder = '0';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'USDC to add from Solana');
  const maxBtn = el('button', 'wpp-tk__chip', 'Max');
  maxBtn.type = 'button';
  amountWrap.append(input, el('span', 'wpp-funds__swap-unit', 'USDC'), maxBtn);
  const have = el('p', 'wpp-funds__have', o.balance === null ? 'Your USDC on Solana could not be read.' : `${six(o.balance)} USDC on Solana`);
  const out = el('p', 'wpp-funds__swap-out');
  const go = el('button', 'wpp-tk__go is-funds-go');
  go.type = 'button';
  const note = el('p', 'wpp-tk__status');
  note.setAttribute('role', 'status');
  let fee: bigint | null = null;
  let lamports: number | null = null;
  let moving = false;
  void solanaMaxFeeFor(10_000_000n).then((f) => {
    fee = f.maxFee;
    refresh();
  });
  void rpcCall<{ value: number }>('getBalance', [o.owner, { commitment: 'confirmed' }])
    .then((b) => (lamports = b.value))
    .catch(() => (lamports = null))
    .finally(refresh);

  function refresh(): void {
    const amount = parseSix(input.value);
    let why: string | null = null;
    if (input.value.trim()) {
      if (amount === null || amount === 0n) why = 'Enter an amount.';
      else if (o.balance !== null && amount > o.balance) why = `You have ${six(o.balance)} USDC on Solana.`;
      else if (amount < MIN_SOLANA_CCTP) why = 'Add at least 1 USDC.';
    }
    if (!why && lamports !== null && lamports < SOL_NEEDED_LAMPORTS) why = 'Needs about 0.005 SOL in this wallet for the Solana network fee. Add a little SOL, then try again.';
    out.textContent = why ?? (amount && fee !== null ? `About ${six(amount > fee ? amount - fee : 0n)} USDC arrives in perps. Circle's fee is at most $${six(fee)}; no other charge.` : fee === null ? 'Reading Circle’s fee…' : '');
    go.textContent = moving ? 'Adding…' : amount && !why ? `Add ${six(amount)} USDC to perps` : 'Add USDC';
    go.disabled = moving || !!why || !amount || fee === null;
  }
  input.addEventListener('input', refresh);
  maxBtn.addEventListener('click', () => {
    if (o.balance) input.value = six(o.balance, 6);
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
      if (maxFee >= amount) throw new Error('The amount is too small for Circle’s fee.');
      note.textContent = 'Confirm in your Solana wallet…';
      const sig = await burnAndSend(o.owner, o.account, amount, maxFee);
      note.textContent = 'Waiting for Solana to confirm…';
      if ((await waitForConfirmation(sig)) === 'failed') throw new Error('The Solana transaction failed. Nothing was moved.');
      note.textContent = 'Sent. Circle is adding it to your perps balance (usually under a minute)…';
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        if ((await circleStatus(sig)) === 'complete') {
          await new Promise((r) => setTimeout(r, 8000));
          note.textContent = 'Done. The USDC is in your perps balance.';
          o.onArrived();
          return;
        }
      }
      note.textContent = 'Still on its way. It will show in your perps balance when Circle finishes.';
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
  wrap.append(el('strong', 'wpp-funds__swap-title', 'Add USDC from Solana'), amountWrap, have, out, go, note, el('p', 'wpp-funds__have', 'Moved by Circle, the issuer of USDC (CCTP), straight into your perps balance.'));
  return wrap;
}
