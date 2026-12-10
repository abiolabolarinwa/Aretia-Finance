/**
 * Perps Funds: "Move USDC from Solana". The connected Solana wallet signs one transaction that Relay (relay.link) turns into USDC in
 * the perps balance on Hyperliquid, usually within a minute. No ETH on Arbitrum is needed. Relay's answer is checked by
 * relaySolana.ts before the wallet sees it, and the wallet's signed transaction is compared with the one shown before it is sent.
 */
import type * as Web3 from '@solana/web3.js';
import { checkSolanaMove, MIN_SOLANA_MOVE, SOLANA_USDC_MINT, type CheckedSolanaMove } from '../swings/perps/relaySolana.js';
import { moveState } from '../swings/perps/relayMove.js';
import { loadWeb3, rpcCall, waitForConfirmation } from './walletSend';
import { checkSignedTransaction } from './walletSignedCheck';
import { receiveSources } from './walletReceive';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The connected Solana wallet's address, or null. */
export function solanaAddress(): string | null {
  return receiveSources()?.solana() ?? null;
}

/** USDC on Solana held by `owner`, in 6-decimal units; null when it cannot be read. */
export async function solanaUsdc(owner: string): Promise<bigint | null> {
  try {
    const r = await rpcCall<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>('getTokenAccountsByOwner', [owner, { mint: SOLANA_USDC_MINT }, { encoding: 'jsonParsed' }]);
    return r.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  } catch {
    return null;
  }
}

const six = (u: bigint, dp = 2): string => {
  const whole = u / 1_000_000n;
  const frac = (u % 1_000_000n).toString().padStart(6, '0').slice(0, dp);
  return dp > 0 ? `${whole}.${frac}` : whole.toString();
};
const parseSix = (typed: string): bigint | null => {
  const t = typed.trim();
  if (!/^\d+(\.\d{0,6})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return BigInt(w!) * 1_000_000n + BigInt(f.padEnd(6, '0'));
};
const hexBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

interface SolanaPanelOptions {
  /** The perps account the USDC goes to. */
  account: string;
  owner: string;
  balance: bigint | null;
  relay(payload: unknown): Promise<unknown>;
  /** After the USDC has arrived in perps. */
  onArrived(): void;
}

/** Builds, has the wallet sign, checks and sends Relay's transaction. Returns the signature. */
async function signAndSend(c: CheckedSolanaMove, owner: string): Promise<string> {
  const web3 = await loadWeb3();
  const ctx = window.AretiaWallet?.getWalletContextState() as { signTransaction?: (tx: Web3.VersionedTransaction) => Promise<Web3.VersionedTransaction> } | undefined;
  if (!ctx?.signTransaction) throw new Error('The connected Solana wallet cannot sign from this page.');
  const tables: Web3.AddressLookupTableAccount[] = [];
  for (const t of c.lookupTables) {
    const info = await rpcCall<{ value: { data: [string, string] } | null }>('getAccountInfo', [t, { encoding: 'base64' }]);
    if (!info.value) throw new Error('A lookup table Relay named could not be read.');
    const data = Uint8Array.from(atob(info.value.data[0]), (ch) => ch.charCodeAt(0));
    tables.push(new web3.AddressLookupTableAccount({ key: new web3.PublicKey(t), state: web3.AddressLookupTableAccount.deserialize(data) }));
  }
  const { value } = await rpcCall<{ value: { blockhash: string } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const instructions = c.instructions.map(
    (ix) =>
      new web3.TransactionInstruction({
        programId: new web3.PublicKey(ix.programId),
        keys: ix.keys.map((k) => ({ pubkey: new web3.PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
        data: hexBytes(ix.data) as unknown as Buffer,
      }),
  );
  const planned = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: new web3.PublicKey(owner), recentBlockhash: value.blockhash, instructions }).compileToV0Message(tables));
  const signed = await ctx.signTransaction(planned);
  const checked = checkSignedTransaction(web3, planned, signed, tables);
  if (!checked.ok) throw new Error(`The wallet returned a different transaction from the one shown (${checked.reason}). Nothing was sent.`);
  return rpcCall<string>('sendTransaction', [toBase64(signed.serialize()), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 3 }]);
}

export function solanaPanel(o: SolanaPanelOptions): HTMLElement {
  const wrap = el('div', 'wpp-funds__swap');
  const amountWrap = el('label', 'wpp-funds__swap-amount');
  const input = el('input', 'wapp__input');
  input.inputMode = 'decimal';
  input.placeholder = '0';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'USDC to move from Solana');
  const maxBtn = el('button', 'wpp-tk__chip', 'Max');
  maxBtn.type = 'button';
  amountWrap.append(input, el('span', 'wpp-funds__swap-unit', 'USDC'), maxBtn);
  const have = el('p', 'wpp-funds__have', o.balance === null ? 'Your USDC on Solana could not be read.' : `${six(o.balance)} USDC on Solana`);
  const out = el('p', 'wpp-funds__swap-out');
  const go = el('button', 'wpp-tk__go is-funds-go');
  go.type = 'button';
  const note = el('p', 'wpp-tk__status');
  note.setAttribute('role', 'status');
  let checked: CheckedSolanaMove | null = null;
  let quoteFor = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let moving = false;

  const refresh = (): void => {
    const amount = parseSix(input.value);
    let why: string | null = null;
    if (input.value.trim()) {
      if (amount === null || amount === 0n) why = 'Enter an amount.';
      else if (o.balance !== null && amount > o.balance) why = `You have ${six(o.balance)} USDC on Solana.`;
      else if (amount < MIN_SOLANA_MOVE) why = 'Move at least 5 USDC.';
    }
    const key = amount?.toString() ?? '';
    if (key !== quoteFor) {
      checked = null;
      out.textContent = '';
    }
    if (why) out.textContent = why;
    go.textContent = moving ? 'Moving…' : checked ? `Add ${six(checked.expectedOut)} USDC to perps` : 'Move USDC';
    go.disabled = moving || !checked || !!why;
    clearTimeout(timer);
    if (!why && amount && key !== quoteFor && !moving) {
      out.textContent = 'Asking Relay…';
      timer = setTimeout(() => void getQuote(amount, key), 450);
    }
  };
  const getQuote = async (amount: bigint, key: string): Promise<void> => {
    quoteFor = key;
    try {
      const data = await o.relay({ action: 'solana-quote', solanaUser: o.owner, account: o.account, amount: amount.toString() });
      const c = checkSolanaMove(data, amount, o.owner, o.account);
      if (quoteFor !== key) return;
      checked = c;
      out.textContent = `About ${six(c.expectedOut)} USDC arrives in perps (at least ${six(c.minOut)}); moving costs about $${six(amount > c.expectedOut ? amount - c.expectedOut : 0n)}. Needs a tiny bit of SOL for the network fee.`;
    } catch (e) {
      if (quoteFor !== key) return;
      checked = null;
      out.textContent = e instanceof Error ? e.message : 'No quote right now.';
    }
    refresh();
  };
  input.addEventListener('input', refresh);
  maxBtn.addEventListener('click', () => {
    if (o.balance) input.value = six(o.balance, 6);
    refresh();
  });
  go.addEventListener('click', () => {
    const c = checked;
    if (!c || moving) return;
    moving = true;
    note.textContent = 'Confirm in your Solana wallet…';
    refresh();
    void (async (): Promise<void> => {
      const sig = await signAndSend(c, o.owner);
      note.textContent = 'Waiting for Solana to confirm…';
      const conf = await waitForConfirmation(sig);
      if (conf === 'failed') throw new Error('The Solana transaction failed. Nothing was moved.');
      note.textContent = 'Sent. Relay is adding it to your perps balance (usually under a minute)…';
      for (let i = 0; i < 150; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        let st: ReturnType<typeof moveState> = 'pending';
        try {
          st = moveState(await o.relay({ action: 'status', requestId: c.requestId }));
        } catch {
          // keep waiting
        }
        if (st === 'refunded') throw new Error('Relay could not finish and gave the USDC back on Solana.');
        if (st === 'failed') throw new Error('Relay reports a failure. Check your wallet; contact Relay support with this wallet address.');
        if (st === 'done') {
          note.textContent = 'Done. The USDC is in your perps balance.';
          o.onArrived();
          return;
        }
      }
      note.textContent = 'Still moving. It will show in your perps balance when it arrives.';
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
  wrap.append(el('strong', 'wpp-funds__swap-title', 'Move USDC from Solana'), amountWrap, have, out, go, note, el('p', 'wpp-funds__have', 'Straight into your perps balance. Moved by Relay (relay.link).'));
  return wrap;
}
