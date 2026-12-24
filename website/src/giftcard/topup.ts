/**
 * "Not enough USDC on Arc" in GiftCard's Wallet step (owner 2026-12-24): instead of stopping, the person can
 *  - move USDC they already hold on another network (Solana, Ethereum, Base, Polygon, Arbitrum, BNB Chain) to their own address on Arc,
 *    through Relay, checked before anything is signed (swings/perps/relayMove.ts, swings/solana/crossBuy.ts), or
 *  - add funds with a Visa or Mastercard through Circle's Arc Onramp (scripts/walletArcOnramp.ts), which sends USDC on Arc to them.
 * What they hold comes from the dashboard's own reading of every network (window.AretiaHoldings). Whatever arrives is read back from the
 * chain by the Wallet step, never assumed.
 */
import { OFFICIAL_DOLLARS, type HeldRow } from '../swings/balance/payWith.js';
import type { NetworkView } from './networks.js';

const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** The smallest move Relay and Aretia's Solana path take. */
const MIN_MOVE = 2;

export interface ElsewhereRow {
  chain: string;
  name: string;
  usd: number;
}

/** The USDC this person holds on networks other than Arc, from the dashboard's holdings. Pure. */
export function usdcElsewhere(rows: readonly HeldRow[]): ElsewhereRow[] {
  const names: Record<string, string> = { solana: 'Solana', ethereum: 'Ethereum', base: 'Base', polygon: 'Polygon', arbitrum: 'Arbitrum', bnb: 'BNB Chain' };
  const out = new Map<string, number>();
  for (const r of rows) {
    if (!r.address || !names[r.chain]) continue;
    const ok = r.chain === 'solana' ? r.address === SOL_USDC : OFFICIAL_DOLLARS[r.chain] === r.address.toLowerCase();
    if (ok && r.value > 0) out.set(r.chain, (out.get(r.chain) ?? 0) + r.value);
  }
  return [...out].map(([chain, usd]) => ({ chain, name: names[chain]!, usd: Math.floor(usd * 100) / 100 })).filter((r) => r.usd >= 0.01).sort((a, b) => b.usd - a.usd);
}

/** How much to move to cover `needUnits` (6 decimals), with 3% room for the move's own cost, never under $2 or over what is held. */
export function moveDollars(needUnits: bigint, held: number): number | null {
  const want = Math.max(MIN_MOVE, Math.ceil((Number(needUnits) / 1e6) * 1.03 * 100) / 100);
  const usd = Math.min(want, held);
  return usd >= MIN_MOVE ? usd : null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function button(text: string, cls: string, on: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', on);
  return b;
}

const holdings = (): HeldRow[] => (window as unknown as { AretiaHoldings?: { rows: HeldRow[] } }).AretiaHoldings?.rows ?? [];

/**
 * The box shown under "Not enough USDC": the person's USDC elsewhere with a Move button each, and Add funds with card.
 * `need` is what is missing on Arc (6 decimals); `arcAddress` is the Ethereum-style wallet paying for the gift; `onArrived` re-reads it.
 */
export function topUpBox(o: { net: NetworkView; arcAddress: string; need: bigint; onArrived: () => void }): HTMLElement {
  const box = el('div', 'gc-topup');
  const say = el('p', 'gc-hint');
  say.setAttribute('role', 'status');
  const list = el('div', 'gc-topup__list');
  box.append(el('h3', 'gc-h3', 'Add USDC on ' + o.net.name), list, say);

  let busy = false;
  const run = async (what: () => Promise<string | null>): Promise<void> => {
    if (busy) return;
    busy = true;
    box.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      const problem = await what();
      say.textContent = problem ?? `Arrived on ${o.net.name}. Checking your balance…`;
      if (!problem) o.onArrived();
    } catch (e) {
      const raw = (e as Error)?.message ?? '';
      say.textContent = /reject|denied|cancel/i.test(raw) ? 'You declined in your wallet. Nothing was moved.' : raw || 'Something went wrong. Nothing was moved.';
    } finally {
      busy = false;
      box.querySelectorAll('button').forEach((b) => (b.disabled = false));
    }
  };

  const draw = (): void => {
    list.replaceChildren();
    const rows = usdcElsewhere(holdings());
    if (rows.length) list.append(el('p', 'gc-muted', 'Your USDC on other networks:'));
    for (const r of rows) {
      const usd = moveDollars(o.need, r.usd);
      const row = el('div', 'gc-topup__row');
      row.append(el('span', '', `${r.name} · $${r.usd.toFixed(2)}`));
      if (usd === null) row.append(el('small', 'gc-muted', 'Under $2: too little to move'));
      else row.append(button(`Move $${usd.toFixed(2)} to ${o.net.name}`, 'gc-btn gc-btn--line', () => void run(() => moveToArc(o.net, r.chain, usd, o.arcAddress, (t) => (say.textContent = t)))));
      list.append(row);
    }
    if (!rows.length && !(window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings) list.append(el('p', 'gc-muted', 'Reading your other wallets…'));
    const card = el('div', 'gc-topup__row');
    card.append(el('span', '', 'Visa or Mastercard'));
    const slot = el('div', 'gc-topup__card');
    void cardButton(o, slot, say);
    card.append(slot);
    list.append(card);
  };
  draw();
  // The dashboard reads every network a moment after the page opens: show the list as soon as it is there.
  if (!(window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings) {
    const t = window.setInterval(() => {
      if (!box.isConnected) return window.clearInterval(t);
      if ((window as unknown as { AretiaHoldings?: unknown }).AretiaHoldings) {
        window.clearInterval(t);
        if (!busy) draw();
      }
    }, 1000);
  }
  return box;
}

async function cardButton(o: { net: NetworkView; arcAddress: string; onArrived: () => void }, slot: HTMLElement, say: HTMLElement): Promise<void> {
  const ramp = await import('../scripts/walletArcOnramp.js');
  const cfg = await ramp.arcOnrampConfig().catch(() => null);
  if (!cfg || !ramp.arcOnrampShown(cfg, ramp.cardTestAsked())) {
    slot.append(el('small', 'gc-muted', 'Paying by card opens here once Circle has approved Aretia for card payments.'));
    return;
  }
  slot.append(button('Add funds with card', 'gc-btn gc-btn--solid', () => {
    const p = ramp.arcOnrampPanel({ wallet: o.arcAddress, cfg, onArrived: () => { say.textContent = 'Your USDC arrived. Checking your balance…'; o.onArrived(); } });
    slot.replaceChildren(p.el);
  }));
}

/** Moves `usd` of USDC from `chain` to the same person's address on Arc. Null when it arrived, otherwise what happened. */
async function moveToArc(net: NetworkView, chain: string, usd: number, arcAddress: string, say: (t: string) => void): Promise<string | null> {
  const units = BigInt(Math.round(usd * 1e6));
  say('Getting a price…');
  if (chain === 'solana') {
    const cross = await import('../swings/solana/crossBuy.js');
    const w = (window as unknown as { AretiaWallet?: { getState(): { account: { address: string } | null }; getWalletContextState(): { signTransaction?: (tx: unknown) => Promise<unknown> } } }).AretiaWallet;
    const user = w?.getState().account?.address;
    const sign = w?.getWalletContextState().signTransaction;
    if (!user || !sign) throw new Error('Connect your Solana wallet in Aretia (the wallet button at the top), then try again.');
    if (!(await cross.crossBuyAvailable())) throw new Error('Moving from Solana is not available right now. Try again later.');
    const q = await cross.crossQuote({ user, recipient: arcAddress, chain: 'arc', token: net.usdc!, mint: SOL_USDC, units });
    say(`About $${q.receive.formatted} arrives on ${net.name}. Confirm in your Solana wallet…`);
    const id = await cross.crossSend(q, sign, { user, mint: SOL_USDC, units });
    say(`On its way to ${net.name}. This usually takes under a minute…`);
    const end = await cross.crossWait(id);
    return end === 'done' ? null : end === 'failed' ? 'The move did not go through. Your USDC is still on Solana.' : 'It is still on its way. Check back in a minute.';
  }
  const ob = await import('../scripts/walletOneBalance.js');
  const rm = await import('../swings/perps/relayMove.js');
  const wallet = await import('./wallet.js');
  const p = wallet.evmProvider();
  if (!p || p.account.toLowerCase() !== arcAddress.toLowerCase()) throw new Error(`Connect ${arcAddress.slice(0, 6)}…${arcAddress.slice(-4)} in your wallet, then try again.`);
  const src = ob.PAY_SOURCES.find((s) => s.chainId === ob.CHAIN_KEY[chain]);
  if (!src) throw new Error('Moving from that network is not available.');
  const amount = (units * 10n ** BigInt(src.decimals)) / 1_000_000n;
  const body = { action: 'buy-token', originChainId: src.chainId, destinationChainId: net.chainId, amount: amount.toString(), user: p.account, recipient: p.account, token: net.usdc };
  const q = rm.checkMove(await ob.relayPost(body), { ...src, permit: true }, amount, p.account, { chainId: net.chainId!, currency: net.usdc!, recipient: p.account });
  if (q.minOut < (units * 90n) / 100n) throw new Error('Too much would be lost moving this amount. Try a larger amount.');
  say(`About $${rm.formatUnits(q.expectedOut, 6)} arrives on ${net.name}.`);
  const trader = { provider: p.provider, evmUser: p.account, solUser: '', silent: false };
  const id = await ob.sendMove(trader, q, src, say, 'move');
  say(`On its way to ${net.name}. This usually takes under a minute…`);
  return ob.relayWait(id, `The move was returned to your wallet on ${src.name}.`);
}

