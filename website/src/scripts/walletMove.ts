/**
 * Move: one page for moving money, wherever it goes. You pick what (a coin you hold, on a network), how much, and where to:
 * one of your own wallets on another network (USDC is moved there through Circle, on the Move USDC screen) or someone else's
 * address on the same network (sent through the Send form). Either way the existing screen does the checks, shows the review and
 * asks your wallet to approve: this page only fills them in. Aretia never holds the money.
 */
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { CCTP_USDC } from '../swings/settlement/cctp.js';
import { closeInsight, openInsight, setInsightTitle } from './walletInsights';
import { receiveSources } from './walletReceive';
import { amountOf, checkRecipient, tokenText } from './walletPaySend';
import { readClipboard } from './walletClipboard';
import './walletMove.css';

/** Networks USDC can be moved between here (the Move USDC screen's list). */
export const BRIDGE_CHAINS: readonly string[] = ['solana', 'ethereum', 'base', 'polygon'];

export type MoveTo = { kind: 'mine'; network: string } | { kind: 'other'; address: string };
export type MovePlan = { kind: 'send' } | { kind: 'bridge'; from: ChainId; to: ChainId } | { kind: 'blocked'; reason: string };

const netName = (n: string): string => (n === 'solana' ? 'Solana' : (CHAINS[n as ChainId]?.name ?? n));

/** How a move is carried out, or why it cannot be. Pure. */
export function planMove(from: string, coin: { address: string; symbol: string } | null, to: MoveTo | null): MovePlan {
  if (!coin) return { kind: 'blocked', reason: 'Choose what to move' };
  if (!to) return { kind: 'blocked', reason: 'Choose where it goes' };
  if (to.kind === 'other') return { kind: 'send' };
  if (to.network === from) return { kind: 'blocked', reason: `This is already your ${netName(from)} wallet` };
  const usdc = CCTP_USDC[from as ChainId];
  if (!usdc || usdc.toLowerCase() !== coin.address.toLowerCase()) return { kind: 'blocked', reason: 'Only USDC moves between networks' };
  if (!BRIDGE_CHAINS.includes(from) || !BRIDGE_CHAINS.includes(to.network)) return { kind: 'blocked', reason: 'USDC moves between Solana, Ethereum, Base and Polygon' };
  return { kind: 'bridge', from: from as ChainId, to: to.network as ChainId };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
const logo = (network: string, cls: string): HTMLImageElement => {
  const img = el('img', cls);
  // The file name comes from Aretia's own list of networks, never from the page's text.
  const known = ['solana', ...Object.keys(CHAINS)].find((c) => c === network) ?? 'solana';
  img.src = `/assets/chains/${known}.png`;
  img.alt = '';
  return img;
};
const short = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Opens the Move page. */
export function openMove(): void {
  const form = document.querySelector<HTMLFormElement>('[data-send-form]');
  const network = form?.querySelector<HTMLSelectElement>('[data-send-network]') ?? null;
  const asset = form?.querySelector<HTMLSelectElement>('[data-send-asset]') ?? null;
  const amountBox = form?.querySelector<HTMLInputElement>('[data-send-amount]') ?? null;
  const toBox = form?.querySelector<HTMLInputElement>('[data-send-to]') ?? null;
  const root = el('div', 'wmv');
  if (!form || !asset || !amountBox || !toBox) {
    root.append(el('p', 'wmv__fine', 'Moving is not available on this page yet.'));
    openInsight({ label: 'Move', el: root });
    return;
  }

  const net = (): string => network?.value ?? 'solana';
  const coins = (): HTMLOptionElement[] => (asset.disabled ? [] : [...asset.options].filter((o) => o.value));
  let coinKey = asset.value || '';
  const coin = (): HTMLOptionElement | null => coins().find((o) => o.value === coinKey) ?? null;
  let amount = '';
  let toMode: 'mine' | 'other' = 'mine';
  let toNet = '';
  let toAddr = '';
  let view: 'main' | 'what' = 'main';

  const setNetwork = (n: string): void => {
    if (!network || network.value === n) return;
    network.value = n;
    network.dispatchEvent(new Event('change', { bubbles: true }));
    coinKey = '';
  };
  const own = (): string[] => {
    const src = receiveSources();
    return [src?.solana() ?? '', src?.evm() ?? ''].filter(Boolean);
  };
  /** Your own wallet on each network Send knows. */
  const myWallets = (): { network: string; address: string }[] => {
    const src = receiveSources();
    const sol = src?.solana() ?? null;
    const evm = src?.evm() ?? null;
    const nets = network ? [...network.options].map((o) => o.value) : ['solana'];
    return nets.map((n) => ({ network: n, address: n === 'solana' ? sol : evm })).filter((w): w is { network: string; address: string } => !!w.address);
  };
  const target = (): MoveTo | null => (toMode === 'other' ? (toAddr.trim() ? { kind: 'other', address: toAddr.trim() } : null) : toNet ? { kind: 'mine', network: toNet } : null);

  // ---- What: networks, then the coins held there
  function drawWhat(): void {
    setInsightTitle('Move what');
    const back = el('button', 'wmv__back', '‹ Back');
    back.type = 'button';
    back.addEventListener('click', () => {
      view = 'main';
      draw();
    });
    const nets = el('div', 'wmv__nets');
    for (const o of network ? [...network.options] : []) {
      const b = el('button', 'wmv__net');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(o.value === net()));
      b.append(logo(o.value, 'wmv__net-logo'), el('span', '', o.text));
      b.addEventListener('click', () => {
        setNetwork(o.value);
        drawWhat();
      });
      nets.append(b);
    }
    const list = el('div', 'wmv__coins');
    const all = coins();
    if (all.length === 0) list.append(el('p', 'wmv__fine', asset!.options[0]?.text ?? 'Nothing to move on this network yet.'));
    for (const o of all) {
      const b = el('button', 'wmv__coin');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(o.value === coinKey));
      const v = Number(o.dataset.value);
      const names = el('span', 'wmv__coin-names');
      names.append(el('strong', '', o.dataset.symbol ?? o.text), el('small', '', o.dataset.name ?? ''));
      const side = el('span', 'wmv__coin-side');
      side.append(el('strong', '', o.dataset.value && Number.isFinite(v) ? usd(v) : '—'), el('small', '', o.dataset.amountText ?? ''));
      b.append(coinPic(o), names, side);
      b.addEventListener('click', () => {
        coinKey = o.value;
        view = 'main';
        draw();
      });
      list.append(b);
    }
    root.replaceChildren(back, nets, list);
  }
  const coinPic = (o: HTMLOptionElement | null): HTMLElement => {
    try {
      const u = new URL(o?.dataset.icon ?? '');
      if (u.protocol === 'https:') {
        const img = el('img', 'wmv__pic');
        img.src = `https://${u.host}${u.pathname}${u.search}`;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        return img;
      }
    } catch {
      // no picture
    }
    if (o?.dataset.native === '1') return logo(net(), 'wmv__pic');
    return el('span', 'wmv__pic', (o?.dataset.symbol ?? '?').slice(0, 2).toUpperCase());
  };

  // ---- The page
  function draw(): void {
    if (view === 'what') return drawWhat();
    setInsightTitle('Move');
    const o = coin();
    const sym = o?.dataset.symbol ?? '';
    const held = Number(o?.dataset.amount);
    const price = Number(o?.dataset.price);

    // Amount, large, with its dollar value
    const hero = el('div', 'wmv__hero');
    const input = el('input', 'wmv__amount');
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.placeholder = '0';
    input.value = amount;
    input.setAttribute('aria-label', `Amount${sym ? ` of ${sym}` : ''}`);
    // The box is as wide as what is typed, so the amount and its coin stay centred together.
    const fit = (): void => void (input.style.width = `${Math.max(1, input.value.length) + 0.4}ch`);
    fit();
    input.addEventListener('input', () => {
      amount = input.value.replace(/[^\d.,]/g, '');
      fit();
      refresh();
    });
    const unit = el('span', 'wmv__unit', sym || '—');
    const row = el('div', 'wmv__amount-row');
    row.append(input, unit);
    const worth = el('p', 'wmv__worth');
    const shares = el('div', 'wmv__shares');
    for (const [label, pct] of [['25%', 0.25], ['50%', 0.5], ['Max', 1]] as const) {
      const b = el('button', 'wmv__share', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (!Number.isFinite(held)) return;
        // Max of the network's own coin leaves a little for the fee.
        const fee = o?.dataset.native === '1' ? (net() === 'solana' ? 0.00001 : held * 0.02) : 0;
        amount = tokenText(Math.max(0, held * pct - (pct === 1 ? fee : 0)), Number(o?.dataset.decimals ?? 9));
        input.value = amount;
        fit();
        refresh();
      });
      shares.append(b);
    }
    hero.append(row, worth, shares);

    // From
    const from = el('button', 'wmv__card wmv__from');
    from.type = 'button';
    const fromText = el('span', 'wmv__card-text');
    fromText.append(el('small', '', 'From'), el('strong', '', o ? `${sym} on ${netName(net())}` : 'Choose a coin'), el('small', '', o ? `Balance ${o.dataset.amountText ?? ''}` : 'Any coin you hold, on any network'));
    const pics = el('span', 'wmv__pics');
    pics.append(coinPic(o), logo(net(), 'wmv__pics-net'));
    from.append(pics, fromText, el('span', 'wmv__chev', '›'));
    from.addEventListener('click', () => {
      view = 'what';
      draw();
    });

    const arrow = el('div', 'wmv__arrow', '↓');
    arrow.setAttribute('aria-hidden', 'true');

    // To
    const toCard = el('div', 'wmv__card wmv__to');
    const seg = el('div', 'wmv__seg');
    seg.setAttribute('role', 'tablist');
    for (const [mode, label] of [['mine', 'My wallets'], ['other', 'Someone else']] as const) {
      const b = el('button', 'wmv__seg-btn', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(toMode === mode));
      b.addEventListener('click', () => {
        toMode = mode;
        draw();
      });
      seg.append(b);
    }
    toCard.append(el('small', 'wmv__label', 'To'), seg);
    if (toMode === 'mine') {
      const list = el('div', 'wmv__wallets');
      // Only the wallets this coin can go to: USDC moves between networks, so other coins have none.
      const mine = myWallets().filter((w) => planMove(net(), o ? { address: o.value, symbol: sym } : null, { kind: 'mine', network: w.network }).kind === 'bridge');
      if (myWallets().length === 0) list.append(el('p', 'wmv__fine', 'Connect a wallet to see your own addresses.'));
      else if (mine.length === 0) list.append(el('p', 'wmv__fine', o ? (BRIDGE_CHAINS.includes(net()) ? `Only USDC moves between your wallets. To move ${sym}, swap it to USDC first, or send it to someone else.` : `USDC moves between Solana, Ethereum, Base and Polygon; ${netName(net())} is not one of them yet.`) : 'Choose what to move first.'));
      if (!mine.some((w) => w.network === toNet)) toNet = mine.length === 1 ? mine[0]!.network : '';
      for (const w of mine) {
        const b = el('button', 'wmv__wallet');
        b.type = 'button';
        b.setAttribute('aria-pressed', String(toNet === w.network));
        const t = el('span', 'wmv__wallet-text');
        t.append(el('strong', '', `${netName(w.network)} wallet`), el('small', '', short(w.address)));
        b.append(logo(w.network, 'wmv__wallet-logo'), t);
        b.addEventListener('click', () => {
          toNet = w.network;
          draw();
        });
        list.append(b);
      }
      toCard.append(list);
    } else {
      const field = el('div', 'wmv__field');
      const addr = el('input', 'wmv__addr');
      addr.placeholder = net() === 'solana' ? 'Solana address or name.sns' : `${netName(net())} address (0x…)`;
      addr.autocomplete = 'off';
      addr.spellcheck = false;
      addr.value = toAddr;
      addr.setAttribute('aria-label', 'Their address');
      const paste = el('button', 'wmv__paste', 'Paste');
      paste.type = 'button';
      paste.addEventListener('click', async () => {
        const t = await readClipboard();
        if (t) {
          toAddr = t.trim().slice(0, 120);
          addr.value = toAddr;
          refresh();
        } else addr.focus();
      });
      addr.addEventListener('input', () => {
        toAddr = addr.value;
        refresh();
      });
      field.append(addr, paste);
      toCard.append(field, el('p', 'wmv__check'));
    }

    const route = el('p', 'wmv__route');
    const go = el('button', 'wapp__btn wapp__btn--primary wmv__go');
    go.type = 'button';
    go.addEventListener('click', () => submit());
    root.replaceChildren(hero, from, arrow, toCard, route, go);

    function refresh(): void {
      const now = amountOf(amount);
      const ok = Number.isFinite(price) && price > 0;
      worth.textContent = now !== null && ok ? `≈ ${usd(now * price)}` : ok ? '≈ $0.00' : o ? 'No dollar price for this coin' : '';
      const over = now !== null && Number.isFinite(held) && now > held;
      const p = planMove(net(), o ? { address: o.value, symbol: sym } : null, target());
      const check = toCard.querySelector<HTMLElement>('.wmv__check');
      let addrOk = true;
      if (check) {
        const c = checkRecipient(toAddr, net(), own(), []);
        check.textContent = c.text;
        check.dataset.tone = c.tone;
        addrOk = c.tone === 'ok' || c.tone === 'warn';
      }
      route.textContent =
        p.kind === 'bridge' ? `Moved as native USDC from ${netName(p.from)} to ${netName(p.to)}. You see the fee and the amount that arrives before you start.` : p.kind === 'send' && o ? `Sent on ${netName(net())}. For someone on another network, move it to your own wallet there first.` : '';
      const ready = p.kind !== 'blocked' && now !== null && now > 0 && !over && addrOk;
      go.disabled = !ready;
      go.textContent = !o ? 'Choose what to move' : now === null || now <= 0 ? 'Enter an amount' : over ? 'Not enough balance' : p.kind === 'blocked' ? p.reason : !addrOk ? 'Check the address' : `Review moving ${sym}`;
    }
    refresh();
  }

  /** Hands the move to the screen that carries it out. */
  function submit(): void {
    const o = coin();
    if (!o) return;
    const p = planMove(net(), { address: o.value, symbol: o.dataset.symbol ?? '' }, target());
    if (p.kind === 'blocked') return;
    closeInsight();
    if (p.kind === 'bridge') {
      window.dispatchEvent(new CustomEvent('aretia:move-usdc', { detail: { from: p.from, to: p.to, amount: amount.replace(/,/g, '') } }));
      return;
    }
    // Same network: the Send form, filled in, opens its own review.
    location.hash = '#/send';
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('[data-pay-tab="send"]')?.click();
      asset!.value = o.value;
      asset!.dispatchEvent(new Event('change', { bubbles: true }));
      amountBox!.value = amount.replace(/,/g, '');
      amountBox!.dispatchEvent(new Event('input', { bubbles: true }));
      toBox!.value = toAddr.trim();
      toBox!.dispatchEvent(new Event('input', { bubbles: true }));
      form!.requestSubmit();
    }, 80);
  }

  // The coin list fills in after a network is chosen: draw again when it changes.
  const watch = new MutationObserver(() => {
    if (!root.isConnected) return watch.disconnect();
    if (!coin() && coins().length > 0 && view === 'main') coinKey = coins()[0]!.value;
    draw();
  });
  watch.observe(asset, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  if (!coin() && coins().length > 0) coinKey = coins()[0]!.value;
  openInsight({ label: 'Move', el: root });
  draw();
}
