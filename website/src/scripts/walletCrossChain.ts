/**
 * The "Move USDC" tab: move native USDC between EVM chains, and between Solana and an EVM chain, through Circle's CCTP. Quotes need no wallet; signing uses
 * the user's own wallet through the same checks as a swap. Everything the user is told comes from `crosschain/view.ts`.
 */
import { CHAINS, SwingsError, type ChainId } from '../swings/core/types.js';
import { MOVE_FEE_PERCENT } from '../swings/core/fee.js';
import { restoreFromCode } from '../swings/orchestrator/remote.js';
import { runtime } from '../swings/runtime.js';
import { CCTP_USDC, MOVE_CAP_RAW } from '../swings/settlement/cctp.js';
import type { SettlementSearch } from '../swings/settlement/engine.js';
import type { CrossChainRuntime } from './crossChainRuntime.js';
import { connectWalletConnect, isProjectId } from '../swings/wallet/walletConnect.js';
import type { SettlementQuote } from '../swings/settlement/types.js';
import { isCanaryAllowed } from '../swings/runtime.js';
import { assessSettlement } from '../swings/settlement/safety.js';
import type { ExecutionRecord } from '../swings/orchestrator/states.js';
import { checkParties, explainMoveError, formatUnits, parseUnits, pickUnfinished, viewQuote, viewStatus } from '../swings/crosschain/view.js';

const CHAIN_CHOICES: ChainId[] = ['solana', 'ethereum', 'base', 'polygon'];
const EXPLORER: Partial<Record<ChainId, string>> = { ethereum: 'https://etherscan.io/tx/', base: 'https://basescan.org/tx/', polygon: 'https://polygonscan.com/tx/', solana: 'https://solscan.io/tx/' };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; attrs?: Record<string, string> } = {}, children: (Node | null | false)[] = []): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (props.class) n.className = props.class;
  if (props.text !== undefined) n.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) n.setAttribute(k, v);
  for (const c of children) if (c) n.append(c);
  return n;
}
const banner = (kind: 'warn' | 'info' | 'ok', text: string): HTMLElement => el('p', { class: `wapp__banner wapp__banner--${kind}`, text });
const short = (a: string): string => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/** Largest single move while Swings is being proven with real money. Defined beside the CCTP builder, which applies it again. */
export { MOVE_CAP_RAW };

const WC_PROJECT_ID = String(import.meta.env.PUBLIC_WALLETCONNECT_PROJECT_ID ?? '');

export function initCrossChain(root: HTMLElement, rt: CrossChainRuntime): { draw(): void; prefill(from: ChainId, to: ChainId, amount: string): void } {
  const { evm, isEnabled, mirror, local, store, providers, engine, orchestrator, adoptWallet, accountFor, usdcBalance, nativeBalance, copyOn, setCopy } = rt;

  const s = {
    from: 'ethereum' as ChainId,
    to: 'polygon' as ChainId,
    amount: '',
    busy: false,
    error: null as string | null,
    balance: null as bigint | null,
    search: null as SettlementSearch | null,
    chosen: null as SettlementQuote | null,
    record: null as ExecutionRecord | null,
    claimable: false,
    walletChoices: null as { uuid: string; name: string }[] | null,
    restoreText: '',
    notice: null as string | null,
  };
  let timer: number | null = null;

  async function loadBalance(): Promise<void> {
    s.balance = null;
    const owner = accountFor(s.from);
    if (owner) s.balance = await usdcBalance(s.from, owner);
  }

  async function getQuotes(): Promise<void> {
    s.error = null;
    s.search = null;
    s.chosen = null;
    const raw = parseUnits(s.amount, 6);
    const sender = accountFor(s.from);
    const recipient = accountFor(s.to);
    if (!sender) return void (s.error = `Connect a ${CHAINS[s.from].kind === 'solana' ? 'Solana' : 'EVM'} wallet for ${CHAINS[s.from].name} first.`);
    if (!recipient) return void (s.error = `Connect a ${CHAINS[s.to].kind === 'solana' ? 'Solana' : 'EVM'} wallet to receive on ${CHAINS[s.to].name}. The USDC is sent to your own account there.`);
    if (raw === null || raw <= 0n) return void (s.error = 'Enter an amount of USDC, for example 25.');
    if (s.from === s.to) return void (s.error = 'Choose two different networks.');
    if (s.balance !== null && raw > s.balance) return void (s.error = `You have ${formatUnits(s.balance, 6)} USDC on ${CHAINS[s.from].name}, which is less than ${formatUnits(raw, 6)}.`);
    s.busy = true;
    draw();
    try {
      s.search = await engine.quote({ sourceChain: s.from, sourceAsset: { chain: s.from, address: CCTP_USDC[s.from]! }, sourceAmount: raw, destinationChain: s.to, destinationAsset: { chain: s.to, address: CCTP_USDC[s.to]! }, sender, recipient }, 'balanced');
      s.chosen = s.search.quotes[0] ?? null;
    } catch (e) {
      s.error = e instanceof SwingsError ? e.message : 'Quotes could not be fetched.';
    } finally {
      s.busy = false;
    }
  }

  async function run(work: () => Promise<ExecutionRecord | void>): Promise<void> {
    s.error = null;
    s.busy = true;
    draw();
    try {
      const r = await work();
      if (r) s.record = r;
    } catch (e) {
      s.error = explainMoveError(e);
    } finally {
      s.busy = false;
      if (s.record) await poll();
      draw();
    }
  }

  async function poll(): Promise<void> {
    if (!s.record) return;
    try {
      const fresh = await orchestrator.get(s.record.id);
      if (fresh) s.record = fresh;
      if (s.record.state === 'SETTLEMENT_PENDING') {
        const a = await orchestrator.advance(s.record.id);
        s.record = a.record;
        s.claimable = a.claimable;
      } else s.claimable = false;
    } catch {
      // A busy or unreachable check changes nothing; the next poll tries again.
    }
    if (timer !== null) window.clearTimeout(timer);
    timer = s.record && !['COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'].includes(s.record.state) && !s.record.needsAttention ? window.setTimeout(() => void poll().then(draw), 15_000) : null;
  }

  function picker(label: string, value: ChainId, on: (c: ChainId) => void): HTMLElement {
    const sel = el('select', { class: 'wapp__input', attrs: { 'aria-label': label } });
    for (const c of CHAIN_CHOICES) sel.append(el('option', { text: CHAINS[c].name, attrs: { value: c, ...(c === value ? { selected: '' } : {}) } }));
    sel.addEventListener('change', () => on(sel.value as ChainId));
    return el('label', { class: 'wapp__field' }, [el('span', { class: 'wapp__eyebrow', text: label }), sel]);
  }

  function connectBox(): HTMLElement {
    const box = el('div', { class: 'wapp__stack' });
    box.append(banner('info', 'Connect your wallet to continue. Use a wallet for Ethereum-style networks, such as MetaMask, Coinbase Wallet or Rabby. Aretia never holds your keys.'));
    if (s.walletChoices === null) {
      const b = el('button', { class: 'wapp__btn wapp__btn--primary', text: 'Find wallets', attrs: { type: 'button' } });
      b.addEventListener('click', () => void evm.discover().then((ws) => { s.walletChoices = ws.map((w) => ({ uuid: w.info.uuid, name: w.info.name })); draw(); }));
      box.append(b);
    } else if (s.walletChoices.length === 0 && !isProjectId(WC_PROJECT_ID)) box.append(banner('warn', 'No EVM wallet was found in this browser.'));
    else {
      if (isProjectId(WC_PROJECT_ID)) {
        const wc = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Connect with WalletConnect (phone or hardware wallet)', attrs: { type: 'button' } });
        wc.addEventListener('click', () => void connectWalletConnect(evm, WC_PROJECT_ID).then(adoptWallet).then(loadBalance).then(draw).then(resumeUnfinished).catch((e: unknown) => { s.error = e instanceof SwingsError ? e.message : 'WalletConnect could not be connected.'; draw(); }));
        box.append(wc);
      }
      for (const w of s.walletChoices) {
        const b = el('button', { class: 'wapp__btn wapp__btn--ghost', text: `Connect ${w.name}`, attrs: { type: 'button' } });
        b.addEventListener('click', () => void evm.connect(w.uuid).then(adoptWallet).then(loadBalance).then(draw).then(resumeUnfinished).catch((e: unknown) => { s.error = e instanceof SwingsError ? e.message : 'The wallet could not be connected.'; draw(); }));
        box.append(b);
      }
    }
    return box;
  }

  function quoteCard(q: SettlementQuote): HTMLElement {
    const v = viewQuote(q, Date.now());
    const card = el('div', { class: 'wapp__card' });
    const pick = el('input', { attrs: { type: 'radio', name: 'cc-quote', ...(s.chosen === q ? { checked: '' } : {}) } });
    pick.addEventListener('change', () => { s.chosen = q; draw(); });
    card.append(el('label', { class: 'wapp__row-actions' }, [pick, el('strong', { text: v.mechanism })]));
    card.append(el('p', { text: `Amount: ${v.amountEntered}. You send ${v.youSend} in all (the fees are added on top). The recipient gets ${v.youReceive}, in ${v.time}.` }));
    const fees = el('ul', { class: 'wapp__list' });
    for (const f of v.fees) fees.append(el('li', { text: `${f.label}: ${f.value}` }));
    card.append(fees);
    if (s.chosen === q) {
      const steps = el('ol', { class: 'wapp__list' });
      for (const st of v.steps) steps.append(el('li', { text: `${st.text}${st.needsSignature ? ' (you sign)' : ''}` }));
      card.append(el('span', { class: 'wapp__eyebrow', text: 'What happens' }), steps, el('p', { class: 'wapp__fine', text: v.trust }));
      const risks = el('ul', { class: 'wapp__list' });
      for (const r of [...v.risks, ...v.requirements]) risks.append(el('li', { text: r }));
      card.append(risks);
    }
    return card;
  }

  function statusCard(r: ExecutionRecord): HTMLElement {
    const v = viewStatus(r, s.claimable);
    const card = el('div', { class: 'wapp__card' });
    card.append(banner(v.tone === 'ok' ? 'ok' : v.tone === 'progress' ? 'info' : 'warn', `${v.title}. ${v.detail}`));
    const hashes = Object.values(r.steps).filter((x) => x.hash);
    if (hashes.length > 0) {
      const ul = el('ul', { class: 'wapp__list' });
      for (const h of hashes) {
        const url = EXPLORER[h.chain];
        ul.append(el('li', {}, [el('span', { text: `${h.stepId} on ${CHAINS[h.chain].name}: ${h.status} · ` }), url ? el('a', { text: short(h.hash!), attrs: { href: url + h.hash, target: '_blank', rel: 'noopener noreferrer' } }) : el('span', { text: h.hash! })]));
      }
      card.append(ul);
    }
    card.append(el('p', { class: 'wapp__fine' }, [el('span', { text: 'Recovery code: ' }), el('code', { text: r.id }), el('span', { text: copyOn() ? (rt.state.copyBehind ? ' (the server copy is behind; this browser has the latest)' : ' (a copy is kept on Aretia\'s server)') : ' (kept only in this browser)' })]));
    const actions = el('div', { class: 'wapp__row-actions' });
    if (v.next === 'sign' && orchestrator.canSign(r.id)) {
      const b = el('button', { class: 'wapp__btn wapp__btn--primary', text: s.busy ? 'Working…' : 'Continue', attrs: { type: 'button' } });
      b.disabled = s.busy;
      b.addEventListener('click', () => void run(() => orchestrator.start(r.id)));
      actions.append(b);
    } else if (v.next === 'sign') {
      // A saved or restored quote is never signed (anyone can write a recovery copy). It is retired and quoted afresh, which
      // sends to the accounts connected here and runs every check again before the wallet is asked.
      card.append(banner('warn', 'This move was saved earlier or restored from a recovery code, so Aretia will not sign it as it is. Get a new quote: it goes to your own connected accounts and is checked again before you sign.'));
      const b = el('button', { class: 'wapp__btn wapp__btn--primary', text: s.busy ? 'Working…' : 'Get a new quote', attrs: { type: 'button' } });
      b.disabled = s.busy;
      b.addEventListener('click', () =>
        void run(async () => {
          const i = r.quote.intent;
          const out = await orchestrator.start(r.id);
          if (out.state !== 'EXPIRED' && out.state !== 'FAILED') return out;
          s.record = null;
          if (CHAIN_CHOICES.includes(i.sourceChain) && CHAIN_CHOICES.includes(i.destinationChain)) {
            s.from = i.sourceChain;
            s.to = i.destinationChain;
            if (typeof i.sourceAmount === 'bigint') s.amount = formatUnits(i.sourceAmount, 6);
          }
          await loadBalance();
          await getQuotes();
        }));
      actions.append(b);
    }
    if (v.next === 'claim') {
      const b = el('button', { class: 'wapp__btn wapp__btn--primary', text: s.busy ? 'Working…' : `Claim on ${CHAINS[r.quote.intent.destinationChain].name}`, attrs: { type: 'button' } });
      b.disabled = s.busy;
      b.addEventListener('click', () => void run(() => orchestrator.claim(r.id)));
      actions.append(b);
    }
    if (v.next === 'check-wallet') {
      for (const step of Object.values(r.steps).filter((x) => x.status === 'sending' || (x.status === 'submitted' && r.needsAttention))) {
        const label = step.stepId === 'mint' ? 'claim' : step.stepId;
        const no = el('button', { class: 'wapp__btn wapp__btn--ghost', text: `The ${label} was not sent`, attrs: { type: 'button' } });
        no.addEventListener('click', () => void run(() => orchestrator.resolveAttention(r.id, { stepId: step.stepId, sent: false })));
        const yes = el('button', { class: 'wapp__btn wapp__btn--ghost', text: `The ${label} was sent…`, attrs: { type: 'button' } });
        yes.addEventListener('click', () => {
          const hash = window.prompt('Paste the transaction hash from your wallet');
          if (hash) void run(() => orchestrator.resolveAttention(r.id, { stepId: step.stepId, sent: true, hash: hash.trim() }));
        });
        actions.append(no, yes);
      }
    }
    if (['COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'].includes(r.state)) {
      const b = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Start another', attrs: { type: 'button' } });
      b.addEventListener('click', () => { s.record = null; s.search = null; s.chosen = null; draw(); });
      actions.append(b);
    }
    card.append(actions);
    return card;
  }

  function recoveryCard(): HTMLElement {
    const c = el('details', { class: 'wapp__card wapp__more' });
    c.append(el('summary', { text: 'Recovery: keep or restore a record of your moves' }));
    if (runtime.recordsConfigured === true) {
      const box = el('input', { attrs: { type: 'checkbox', ...(copyOn() ? { checked: '' } : {}) } });
      box.addEventListener('change', () => {
        setCopy(box.checked);
        draw();
      });
      c.append(el('label', { class: 'wapp__row-actions' }, [box, el('span', { text: 'Keep a recovery copy of my moves on Aretia\'s server' })]), el('p', { class: 'wapp__fine', text: 'The copy holds the move\'s states, amounts, transaction hashes and the two wallet addresses. It has no keys. Only the recovery code opens it, so keep that code safe; anyone who has it can read the copy.' }));
    } else c.append(el('p', { class: 'wapp__fine', text: 'Your moves are kept in this browser only. If you clear its data, keep the transaction hashes from your wallet to follow a move.' }));
    const code = el('input', { class: 'wapp__input', attrs: { placeholder: 'Recovery code (starts with x_)', 'aria-label': 'Recovery code', autocomplete: 'off', value: s.restoreText } });
    code.addEventListener('input', () => { s.restoreText = code.value; });
    const go = el('button', { class: 'wapp__btn wapp__btn--ghost', text: 'Restore a move', attrs: { type: 'button' } });
    go.addEventListener('click', () =>
      void restoreFromCode(s.restoreText, mirror, local)
        .then(async (rec) => {
          s.record = rec;
          s.notice = null;
          await adoptWallet();
          await poll();
        })
        .catch((e: unknown) => {
          s.error = e instanceof SwingsError ? e.message : 'The move could not be restored.';
        })
        .finally(draw));
    c.append(code, go);
    return c;
  }

  function draw(): void {
    root.replaceChildren();
    const card = el('div', { class: 'wapp__card' });
    card.append(el('h2', { class: 'wapp__h2', text: 'Move USDC to another network' }));
    const steps = el('ol', { class: 'wapp__steps' });
    for (const t of ['Pick the networks and amount', 'Check the quote', 'Approve in your wallet', 'Collect on the other network']) steps.append(el('li', { text: t }));
    card.append(steps);
    card.append(el('details', { class: 'wapp__more' }, [el('summary', { text: 'How does this work, and is it safe?' }), el('p', { text: "Circle, the company that issues USDC, lets USDC be sent between networks without a bridge: your USDC is destroyed on the first network and Circle issues the same amount on the second. You never hold a wrapped copy, and nobody else holds your funds in between." }), el('p', { text: `Aretia charges ${MOVE_FEE_PERCENT} of the amount you enter, added on top and paid in USDC on the sending network; Circle's fee for a fast transfer is added on top too. So the amount you enter is what arrives.` }), el('p', { text: 'The USDC always goes to your own account on the other network. To move to or from Solana you need both a Solana wallet and an Ethereum-style wallet connected. BNB Chain is not supported by Circle.' }), el('p', { text: 'The last step needs a little of the other network\'s coin (for example ETH on Base) to pay its network fee. If you do not have any, get some first.' })]));
    const involves = (kind: 'solana' | 'evm'): boolean => [s.from, s.to].some((c) => CHAINS[c].kind === kind);
    if (!s.record && involves('evm') && !evm.account) {
      card.append(connectBox());
      if (s.error) card.append(banner('warn', s.error));
    }
    if (!s.record && involves('solana') && !rt.solanaAddress()) card.append(banner('info', 'Connect a Solana wallet with the Connect wallet button at the top of the page to use Solana here.'));
    const connected = [evm.account ? `${evm.walletName ?? 'EVM wallet'} · ${short(evm.account)}` : null, rt.solanaAddress() ? `Solana · ${short(rt.solanaAddress()!)}` : null].filter(Boolean).join('   ');
    if (connected) card.append(el('p', { class: 'wapp__fine', text: connected }));
    if (s.record) {
      root.append(card, statusCard(s.record));
      if (s.error) card.append(banner('warn', s.error));
      return;
    }
    card.append(picker('From', s.from, (c) => { s.from = c; s.search = null; s.chosen = null; void loadBalance().then(draw); draw(); }), picker('To', s.to, (c) => { s.to = c; s.search = null; s.chosen = null; draw(); }));
    const amount = el('input', { class: 'wapp__swap-amount', attrs: { inputmode: 'decimal', placeholder: '0.0', autocomplete: 'off', 'aria-label': 'USDC amount', value: s.amount } });
    amount.addEventListener('input', () => { s.amount = amount.value; });
    card.append(el('label', { class: 'wapp__field' }, [el('span', { class: 'wapp__eyebrow', text: s.balance === null ? 'Amount (USDC)' : `Amount (USDC), you have ${formatUnits(s.balance, 6)}` }), amount]));
    const get = el('button', { class: 'wapp__btn wapp__btn--primary', text: s.busy ? 'Checking…' : 'Get quotes', attrs: { type: 'button' } });
    get.disabled = s.busy;
    get.addEventListener('click', () => void getQuotes().then(draw));
    card.append(get);
    if (s.error) card.append(banner('warn', s.error));
    root.append(card, recoveryCard());
    if (s.search) {
      for (const q of s.search.quotes) root.append(quoteCard(q));
      for (const d of s.search.declined) root.append(banner('info', `${d.providerId}: ${d.reason}`));
      for (const f of s.search.failures) root.append(banner('warn', `${f.providerId}: ${f.message}`));
      if (s.chosen) {
        const go = el('button', { class: 'wapp__btn wapp__btn--primary', text: `Start: send ${formatUnits(s.chosen.sourceTotal ?? s.chosen.sourceAmount, 6)} USDC (${formatUnits(s.chosen.destinationAmount, 6)} USDC arrives)`, attrs: { type: 'button' } });
        go.addEventListener('click', () =>
          void run(async () => {
            const q = s.chosen!;
            const parties = checkParties(q.intent, accountFor);
            if (parties.error) throw new SwingsError('invalid', parties.error);
            if (parties.confirmRecipient && !window.confirm(parties.confirmRecipient)) return;
            if (!(await isCanaryAllowed(q.intent.sender))) throw new SwingsError('not-enabled', 'Moving USDC is limited to a first group of wallets while it is being proven. This wallet is not in that group yet.');
            const [native, sourceNative, existing] = await Promise.all([nativeBalance(q.intent.destinationChain, q.intent.recipient), nativeBalance(q.intent.sourceChain, q.intent.sender), store.list()]);
            const verdict = assessSettlement(q, { now: Date.now(), provider: providers.find((p) => p.id === q.providerId) ?? null, enabledChains: CHAIN_CHOICES.filter(isEnabled), sourceBalance: s.balance, destinationNativeBalance: native, sourceNativeBalance: sourceNative, existing, maxAmount: MOVE_CAP_RAW });
            if (verdict.verdict === 'block') throw new SwingsError('invalid', verdict.blockers.join(' '));
            for (const c of verdict.confirmations) if (!window.confirm(`${c}

Continue anyway?`)) return;
            await adoptWallet();
            const rec = await orchestrator.create(q);
            return orchestrator.start(rec.id);
          }));
        root.append(el('div', { class: 'wapp__card' }, [go]));
      }
    }
  }

  /**
   * Picks up an unfinished move, for example after a reload or after the tab was closed during the wait. It runs each time the
   * tab is shown and the accounts are known, not only once at start: at page load no wallet is connected yet, so a single early
   * look would find nothing and the person would have no way to claim.
   */
  let resumeKey = '';
  async function resumeUnfinished(): Promise<void> {
    if (s.record) return;
    const accounts = [evm.account, rt.solanaAddress()];
    const key = accounts.filter(Boolean).join('|').toLowerCase();
    if (key === '' || key === resumeKey) return;
    resumeKey = key;
    const mine = pickUnfinished(await orchestrator.active(), accounts);
    if (!mine || s.record) return;
    s.record = mine;
    await adoptWallet();
    await poll();
    draw();
  }

  return {
    draw() {
      void loadBalance().then(draw);
      draw();
      void resumeUnfinished();
    },
    /** Fills the move from the Move page (From, To, amount) and fetches the quotes, so the person only reviews and starts it. */
    prefill(from, to, amount) {
      if (s.record || s.busy || !CHAIN_CHOICES.includes(from) || !CHAIN_CHOICES.includes(to)) return draw();
      s.from = from;
      s.to = to;
      s.amount = amount;
      s.search = null;
      s.chosen = null;
      void loadBalance()
        .then(getQuotes)
        .then(draw);
      draw();
    },
  };
}
