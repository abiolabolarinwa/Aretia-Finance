/**
 * The wallet's side of referrals (docs/referrals.md): remember which swaps to report, report them once the person is signed in, and the
 * "Referrals" page where a referrer sees their own link and numbers. Reading the numbers needs the wallet-signed sign-in the account
 * features already use (a free message, never a transaction). Nothing here moves money; the owner pays referrers by hand.
 */
import { AccountClient, type Session, type Signer } from '../swings/account/client.js';
import { browserStorage } from '../swings/history.js';
import { CHAINS, EVM_NATIVE_ADDRESS, isChainId, type ChainId } from '../swings/core/types.js';
import { HUB_TOKENS } from '../swings/dex/hubs.js';
import { KNOWN_TOKENS } from './walletTools.js';
import { REFERRAL_CONFIG, referralShare, captureFromSearch, dropCapture, readStoredRef, referralLink, referrerPercentOfVolume, storeCapture, type KeyValue } from '../swings/referrals/core.js';
import { takeFeeTxs } from '../swings/referrals/feeTxLog.js';
import { shareButton } from './walletShareButton';

const QUEUE_KEY = 'aretia-referral-queue-v1';
const API = '/api/swings-referrals';
const MAX_AGE_MS = REFERRAL_CONFIG.maxTxAgeHours * 3_600_000;

interface Queued { chain: ChainId; txs: string[]; at: number }

let signerNow: () => Signer | null = () => null;
const account = new AccountClient(browserStorage());

/** The swap card hands over how to sign (the same signer the "Save to my wallet" button uses). */
export function registerReferralSigner(fn: () => Signer | null): void {
  signerNow = fn;
}

/**
 * Asks the server to sign the time of this link visit, once per stored referrer. A referral binds only from that signed time, so
 * swaps made before the visit never earn anything.
 */
async function ensureCapture(): Promise<string | undefined> {
  const store = browserStorage() as KeyValue | null;
  const stored = readStoredRef(store, Date.now());
  if (!stored) return undefined;
  if (stored.capture) return stored.capture;
  try {
    const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'capture', ref: stored.ref }) });
    const body = (await res.json().catch(() => null)) as { capture?: string } | null;
    if (res.ok && typeof body?.capture === 'string') {
      storeCapture(store, Date.now(), stored.ref, body.capture);
      return body.capture;
    }
  } catch {
    // tried again on the next page or report
  }
  return undefined;
}

/** Stores the first-touch referrer from the page address. Called on every page; touches nothing when there is no `?ref=`. */
export function captureReferrer(): void {
  try {
    if (captureFromSearch(location.search, browserStorage() as KeyValue | null, Date.now())) void ensureCapture();
  } catch {
    // no storage: no referral, nothing else changes
  }
}

const readQueue = (): Queued[] => {
  try {
    const v: unknown = JSON.parse(browserStorage()?.getItem(QUEUE_KEY) ?? '[]');
    return Array.isArray(v) ? (v as Queued[]).filter((q) => q && isChainId(q.chain) && Array.isArray(q.txs) && typeof q.at === 'number') : [];
  } catch {
    return [];
  }
};
const writeQueue = (q: Queued[]): void => {
  try {
    browserStorage()?.setItem(QUEUE_KEY, JSON.stringify(q.slice(-20)));
  } catch {
    // not remembered: the swap is simply not reported
  }
};

/** Called when a swap has confirmed. Does nothing unless this browser arrived through a referral link. */
export function swapConfirmed(chain: ChainId, txId: string | undefined): void {
  if (!txId || !readStoredRef(browserStorage() as KeyValue | null, Date.now())) return;
  const txs = [...new Set([...takeFeeTxs(chain), txId])];
  writeQueue([...readQueue(), { chain, txs, at: Date.now() }]);
  void flushReferrals();
}

/** How many confirmed swaps are waiting to be reported (they are reported once the person has signed in). */
export const pendingReports = (): number => readQueue().filter((q) => Date.now() - q.at < MAX_AGE_MS).length;

let flushing = false;
/** Reports waiting swaps if the person is signed in. Safe to call any time. */
export async function flushReferrals(): Promise<void> {
  if (flushing) return;
  const sg = signerNow();
  const session = sg ? account.session(sg.family, sg.address) : null;
  if (!session) return;
  flushing = true;
  try {
    const ref = readStoredRef(browserStorage() as KeyValue | null, Date.now())?.ref;
    const capture = await ensureCapture();
    const keep: Queued[] = [];
    for (const item of readQueue()) {
      if (Date.now() - item.at >= MAX_AGE_MS) continue;
      const family = CHAINS[item.chain].kind === 'solana' ? 'solana' : 'evm';
      if (family !== sg!.family) {
        keep.push(item);
        continue;
      }
      try {
        const r = await account.call<{ reason?: string; results?: { result: string }[] }>(session, { op: 'record', ref, capture, chain: item.chain, txs: item.txs, swapTx: item.txs[item.txs.length - 1] }, API);
        // A capture the server no longer accepts (its secret changed) is dropped so the next report gets a new one; the swap is kept.
        if (r.reason === 'bad-capture') {
          dropCapture(browserStorage() as KeyValue | null, Date.now());
          keep.push(item);
          continue;
        }
        // A transaction the node could not show yet is tried again; everything else is final.
        if ((r.results ?? []).some((x) => x.result === 'pending' || x.result === 'unreadable')) keep.push(item);
      } catch {
        keep.push(item);
      }
    }
    writeQueue(keep);
  } finally {
    flushing = false;
  }
}

const REF_CSS = `
.rf{display:grid;gap:14px;max-width:560px;margin:0 auto}
.rf-hero{position:relative;overflow:hidden;padding:22px 20px 20px;border-radius:24px;color:#fff;background:radial-gradient(120% 90% at 100% 0%,#60a5fa 0%,transparent 55%),linear-gradient(150deg,#2563eb,#1e40af)}
.rf-hero__kicker{position:relative;font-size:11px;font-weight:700;letter-spacing:.18em;opacity:.8}
.rf-hero__big{position:relative;margin:6px 0;font-size:22px;line-height:1.2;font-weight:650;max-width:15ch;color:#fff}
.rf-hero__big b{display:block;font-size:52px;line-height:1;letter-spacing:-.03em;font-weight:800}
.rf-hero__sub{position:relative;margin:0;font-size:13px;line-height:1.45;opacity:.85;max-width:34ch;color:#fff}
.rf-hero__coins i{position:absolute;width:var(--s);height:var(--s);border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff7c2,#fbbf24 55%,#b45309);box-shadow:inset 0 0 0 2px rgba(255,255,255,.35),0 6px 16px rgba(0,0,0,.25);animation:rf-float 5s ease-in-out infinite}
.rf-hero__coins i:nth-child(1){--s:34px;right:22px;top:20px}
.rf-hero__coins i:nth-child(2){--s:22px;right:70px;top:58px;animation-delay:-1.2s}
.rf-hero__coins i:nth-child(3){--s:16px;right:28px;top:84px;animation-delay:-2.4s}
.rf-hero__coins i:nth-child(4){--s:12px;right:96px;top:22px;animation-delay:-3.1s;opacity:.8}
.rf-hero__coins i:nth-child(5){--s:26px;right:-6px;bottom:14px;animation-delay:-.6s;opacity:.9}
@keyframes rf-float{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-7px) rotate(8deg)}}
@media (prefers-reduced-motion:reduce){.rf-hero__coins i{animation:none}}
.rf-ticket{position:relative;padding:16px;border-radius:20px;background:var(--ap-fill,var(--color-bg-alt));border:1.5px dashed color-mix(in srgb,var(--color-brand,#2563eb) 45%,transparent)}
.rf-ticket__label{display:block;font-size:12px;font-weight:600;color:var(--color-muted);margin-bottom:8px}
.rf-ticket__link{width:100%;box-sizing:border-box;padding:12px;border:0;border-radius:12px;background:var(--color-bg);color:inherit;font:inherit;font-family:var(--font-mono,ui-monospace),Menlo,Consolas,monospace;font-size:13px;text-overflow:ellipsis}
.rf-ticket__acts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.rf-btn{font:inherit;font-weight:600;font-size:14px;padding:12px;border-radius:14px;border:0;cursor:pointer;background:var(--color-bg);color:var(--color-strong,inherit);display:inline-flex;align-items:center;justify-content:center;gap:6px}
.rf-btn--solid{background:var(--color-brand,#2563eb);color:#fff}
.rf-btn--ghost{padding:8px 14px;font-size:13px;background:color-mix(in srgb,var(--color-brand,#2563eb) 12%,transparent);color:var(--color-brand,#2563eb)}
.rf-btn:disabled{opacity:.6;cursor:default}
.rf-btn:active{transform:scale(.97)}
.rf-fine{margin:8px 0 0;font-size:12px;line-height:1.45;color:var(--color-muted)}
.rf-empty{text-align:center;color:var(--color-muted)}
.rf-steps{list-style:none;margin:4px 0;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;position:relative}
.rf-steps::before{content:'';position:absolute;left:16%;right:16%;top:17px;border-top:2px dotted color-mix(in srgb,var(--color-brand,#2563eb) 40%,transparent)}
.rf-steps li{position:relative;display:grid;justify-items:center;text-align:center;gap:4px}
.rf-steps__n{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:700;background:var(--color-brand,#2563eb);color:#fff;box-shadow:0 0 0 5px var(--color-bg)}
.rf-steps strong{font-size:14px}
.rf-steps small{font-size:11.5px;line-height:1.35;color:var(--color-muted)}
.rf-stats{padding:16px;border-radius:20px;background:var(--ap-fill,var(--color-bg-alt))}
.rf-stats__head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}
.rf-stats__head h3{margin:0;font-size:16px}
.rf-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.rf-tile{padding:12px 10px;border-radius:14px;background:var(--color-bg);display:grid;gap:2px}
.rf-tile b{font-size:24px;line-height:1.1;letter-spacing:-.02em}
.rf-tile span{font-size:11.5px;color:var(--color-muted)}
.rf-owed__h{margin-top:14px}
.rf-owed{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.rf-owed li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px;border-radius:14px;background:var(--color-bg)}
.rf-owed strong{display:block;font-size:15px}
.rf-owed small{display:block;font-size:11.5px;color:var(--color-muted)}
.rf-owed__vol{text-align:right;font-size:13px}
.rf-fold{padding:4px 16px;border-radius:16px;background:var(--ap-fill,var(--color-bg-alt))}
.rf-fold summary{cursor:pointer;padding:10px 0;font-weight:600;font-size:14px}
.rf-fold ul{padding-left:18px;margin:0 0 12px}
.rf-fold ul li{margin-bottom:6px}
.rf-fold>p{margin:0 0 12px}
`;

// ------------------------------------------------------------------------------------------------ the page

interface Mine {
  revoked: boolean;
  traders: number;
  activeTraders: number;
  tradersWithSwaps: number;
  notCounted: { capped: number; flagged: number; otherFamily: number };
  totals: { chain: string; asset: string; swaps: number; fee: string; volume: string; owed: string }[];
}

function units(raw: string, decimals: number): string {
  const n = BigInt(raw);
  const d = 10n ** BigInt(decimals);
  const whole = n / d;
  const frac = (n % d).toString().padStart(decimals, '0').slice(0, 6).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? '.' + frac : ''}`;
}

function assetLabel(chain: string, asset: string): { symbol: string; decimals: number } {
  if (!isChainId(chain)) return { symbol: asset.slice(0, 6), decimals: 0 };
  const info = CHAINS[chain];
  if (asset === EVM_NATIVE_ADDRESS) return { symbol: info.nativeSymbol, decimals: info.nativeDecimals };
  if (chain === 'solana') {
    const k = KNOWN_TOKENS.find((t) => t.mint === asset);
    return k ? { symbol: k.symbol, decimals: k.decimals } : { symbol: asset.slice(0, 6), decimals: 0 };
  }
  const h = HUB_TOKENS[chain]?.find((t) => t.address.toLowerCase() === asset.toLowerCase());
  return h ? { symbol: h.symbol, decimals: h.decimals } : { symbol: asset.slice(0, 6), decimals: 0 };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Draws the Referrals page into `root`. `getAddress` is the connected wallet (for the link); the numbers need the sign-in. */
export function initReferrals(root: HTMLElement): { onShow(): void } {
  let mine: Mine | null = null;
  /** Whose numbers and message are on the page; they are never shown beside another wallet's link. */
  let shownFor: string | null = null;
  let message = '';
  let busy = false;
  const who = (sg: Signer | null): string | null => (sg ? `${sg.family}:${sg.address}` : null);

  async function load(): Promise<void> {
    const sg = signerNow();
    if (!sg || busy) return;
    busy = true;
    message = '';
    draw();
    try {
      const session: Session = account.session(sg.family, sg.address) ?? (await account.signIn(sg));
      const got = await account.call<Mine>(session, { op: 'mine' }, API);
      // The wallet changed while this was loading: the answer belongs to the last one.
      if (who(signerNow()) !== who(sg)) return;
      mine = got;
      void flushReferrals();
    } catch (e) {
      if (who(signerNow()) !== who(sg)) return;
      message = e instanceof Error ? (/reject|declin|denied/i.test(e.message) ? 'The sign-in was declined, so nothing was loaded.' : e.message) : 'Your numbers could not be loaded.';
    } finally {
      busy = false;
      draw();
    }
  }

  function draw(): void {
    root.textContent = '';
    const sg = signerNow();
    if (who(sg) !== shownFor) {
      mine = null;
      message = '';
      shownFor = who(sg);
    }
    const page = el('div', 'rf');

    // The hero: what you get, in one line, on Aretia indigo with a few floating coins.
    const hero = el('section', 'rf-hero');
    const coins = el('span', 'rf-hero__coins');
    coins.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) coins.append(el('i'));
    hero.append(coins, el('span', 'rf-hero__kicker', 'INVITE FRIENDS'));
    const big = el('h2', 'rf-hero__big');
    big.append(el('b', '', '20%'), document.createTextNode(' of the fee, back to you'));
    hero.append(big, el('p', 'rf-hero__sub', `About ${referrerPercentOfVolume()} of what they swap, for ${REFERRAL_CONFIG.windowDays} days after a friend's first swap. They pay the same 0.58% as everyone; your share comes out of Aretia's fee.`));
    page.append(hero);

    if (!sg) {
      page.append(el('p', 'rf-empty', 'Connect your wallet to get your invite link.'));
    } else {
      const link = referralLink(sg.address);
      // The link as a ticket: a dashed edge, the link, then Copy and Share.
      const ticket = el('section', 'rf-ticket');
      ticket.append(el('span', 'rf-ticket__label', 'Your invite link'));
      const input = el('input', 'rf-ticket__link');
      input.type = 'text';
      input.readOnly = true;
      input.value = link;
      input.setAttribute('aria-label', 'Your referral link');
      const acts = el('div', 'rf-ticket__acts');
      const copy = el('button', 'rf-btn rf-btn--solid', 'Copy link');
      copy.type = 'button';
      copy.addEventListener('click', () => {
        void navigator.clipboard?.writeText(link).then(
          () => {
            copy.textContent = 'Copied ✓';
            setTimeout(() => (copy.textContent = 'Copy link'), 1800);
          },
          () => input.select(),
        );
      });
      const share = shareButton(referralShare(link));
      share.classList.add('rf-btn');
      acts.append(copy, share);
      ticket.append(input, acts, el('p', 'rf-fine', 'The link holds only your public wallet address, nothing private.'));
      page.append(ticket);

      const pending = pendingReports();
      if (pending > 0 && !account.session(sg.family, sg.address)) page.append(el('p', 'wapp__banner wapp__banner--info', `${pending} of your swap${pending === 1 ? '' : 's'} came through a referral link and ${pending === 1 ? 'is' : 'are'} waiting to be counted. Sign in below (a free message, not a transaction) to count ${pending === 1 ? 'it' : 'them'} for the person who invited you.`));
    }

    // Three steps, joined by a dotted line.
    const steps = el('ol', 'rf-steps');
    for (const [n, t, d] of [
      ['1', 'Share', 'Send your link to a friend.'],
      ['2', 'They swap', 'They trade in Aretia as usual.'],
      ['3', 'You earn', 'Your share is recorded per swap.'],
    ]) {
      const li = el('li');
      li.append(el('span', 'rf-steps__n', n), el('strong', '', t), el('small', '', d));
      steps.append(li);
    }
    page.append(steps);

    if (sg) {
      const stats = el('section', 'rf-stats');
      const head = el('div', 'rf-stats__head');
      head.append(el('h3', '', 'Your numbers'));
      const btn = el('button', 'rf-btn rf-btn--ghost', busy ? 'Waiting for your wallet…' : mine ? 'Refresh' : 'Show my numbers');
      btn.type = 'button';
      btn.disabled = busy;
      btn.addEventListener('click', () => void load());
      head.append(btn);
      stats.append(head);
      if (message) stats.append(el('p', 'wapp__banner wapp__banner--warn', message));
      const tile = (v: string, l: string): HTMLElement => {
        const t = el('div', 'rf-tile');
        t.append(el('b', '', v), el('span', '', l));
        return t;
      };
      const grid = el('div', 'rf-tiles');
      grid.append(tile(mine ? String(mine.traders) : '–', 'Friends joined'), tile(mine ? String(mine.activeTraders) : '–', 'Still earning'), tile(mine ? String(mine.tradersWithSwaps) : '–', 'Have swapped'));
      stats.append(grid);
      if (!mine && !busy) stats.append(el('p', 'rf-fine', 'Your wallet signs a free message to show these. It is not a transaction.'));
      if (mine) {
        if (mine.revoked) stats.append(el('p', 'wapp__banner wapp__banner--warn', 'Referral earnings on this address have been switched off by Aretia, for example after misuse. Nothing is owed from now on.'));
        if (mine.totals.length === 0) stats.append(el('p', 'rf-fine', 'Nothing owed yet. Share your link to get started.'));
        else {
          const list = el('ul', 'rf-owed');
          for (const t of mine.totals) {
            const a = assetLabel(t.chain, t.asset);
            const net = isChainId(t.chain) ? CHAINS[t.chain].name : t.chain;
            const li = el('li');
            const left = el('div');
            left.append(el('strong', '', `${units(t.owed, a.decimals)} ${a.symbol}`), el('small', '', `${net} · ${t.swaps} swap${t.swaps === 1 ? '' : 's'}`));
            const right = el('div', 'rf-owed__vol');
            right.append(el('small', '', 'Their volume'), el('span', '', `${units(t.volume, a.decimals)} ${a.symbol}`));
            li.append(left, right);
            list.append(li);
          }
          stats.append(el('span', 'rf-ticket__label rf-owed__h', 'Recorded for you (estimate)'), list);
        }
        const nc = mine.notCounted;
        if (nc.capped + nc.flagged + nc.otherFamily > 0) stats.append(el('p', 'rf-fine', `Not counted: ${nc.capped} over the daily limit, ${nc.flagged} that looked automated, ${nc.otherFamily} on a network your address cannot be paid on (an Ethereum-style address earns on Ethereum-style networks; a Solana address earns on Solana).`));
      }
      page.append(stats);
    }

    const fold = (title: string, body: HTMLElement): HTMLElement => {
      const d = el('details', 'rf-fold');
      d.append(el('summary', '', title), body);
      return d;
    };
    page.append(fold('How and when you are paid', el('p', 'rf-fine', `Payouts are made by Aretia by hand, not automatically, on a schedule Aretia sets, in the coin each amount is owed in, to the address you signed in with, and only once what you are owed is worth at least about $${REFERRAL_CONFIG.minimumPayoutUsd}. This page shows what is recorded; it is not a balance you can withdraw.`)));
    const ul = el('ul', 'rf-fine');
    for (const t of [
      'There is no guarantee of any amount, or that the programme continues. Aretia can change the share, the window, the limits or stop it at any time; changes apply to swaps after the change.',
      'Only swaps that really paid the Aretia fee count, checked on the blockchain. Swaps by yourself, by wallets you control, or between people who invited each other do not count.',
      'Daily limits apply, and swaps that look automated earn nothing. Misuse voids all earnings on the address and can end it for good.',
      'Figures here are estimates for your information. Nothing on this page is financial, tax or legal advice, and you are responsible for any tax on what you receive.',
    ]) ul.append(el('li', '', t));
    page.append(fold('Terms', ul));
    root.append(page);
  }

  const style = document.createElement('style');
  style.textContent = REF_CSS;
  document.head.append(style);
  draw();
  return {
    onShow(): void {
      draw();
      void flushReferrals();
    },
  };
}
