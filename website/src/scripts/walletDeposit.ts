/**
 * Deposit: a sheet that asks how the money is coming in. Crypto shows the wallet's own address for USDC on each network (with a QR
 * code); Card or PayPal opens the buy-with-cash screen; Exchanges says how to withdraw USDC from one to this wallet. Nothing is sent
 * anywhere: the addresses are the ones the connected wallet already shared with this page, and Aretia never holds the money.
 */
import { closeInsight, openInsight, setInsightTitle } from './walletInsights';
import { receiveSources } from './walletReceive';
import { addressRow } from './walletAddressRow';
import { evmProvider } from './walletEvmEvent';
import { ProfileClient } from '../profile/client';
import { browserStorage } from '../swings/history';

/** The signed-in person's Aretia username, from the saved profile session, or null. */
function myUsername(): string | null {
  return new ProfileClient(browserStorage()).saved()?.profile.username ?? null;
}
import './walletDeposit.css';

/** Set by "Move to Perps": the Perps page opens Add funds by itself (walletPerps.ts). */
export const PERP_FUNDS_ASK = 'aretia:open-perp-funds';

/** Goes to the perps account with Add funds open. */
export function moveToPerps(): void {
  try {
    sessionStorage.setItem(PERP_FUNDS_ASK, '1');
  } catch {
    // storage blocked: Perps opens without the sheet
  }
  closeInsight();
  location.hash = '#/perps/account';
}

export interface DepositNetwork {
  id: string;
  name: string;
  address: string;
  /** Where the USDC ends up, in plain words. */
  note: string;
}

/** The networks USDC can be sent to this wallet on, with where it lands. Pure. */
export function depositNetworks(solana: string | null, evm: string | null): DepositNetwork[] {
  const out: DepositNetwork[] = [];
  const wallet = (name: string): string => `Arrives in your wallet on ${name}. To trade perps with it, press Move to Perps once it arrives.`;
  if (solana) out.push({ id: 'solana', name: 'Solana', address: solana, note: wallet('Solana') });
  if (evm) {
    out.push(
      { id: 'hyperliquid', name: 'Hyperliquid', address: evm, note: 'Arrives straight in your perps balance, ready to trade. Choose the Hyperliquid network when you send.' },
      { id: 'arbitrum', name: 'Arbitrum', address: evm, note: 'Arrives in your wallet on Arbitrum, the quickest way into perps: press Move to Perps once it arrives.' },
      { id: 'ethereum', name: 'Ethereum', address: evm, note: wallet('Ethereum') },
      { id: 'bnb', name: 'BNB Chain', address: evm, note: wallet('BNB Chain') },
      { id: 'polygon', name: 'Polygon', address: evm, note: wallet('Polygon') },
    );
  }
  return out;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const ICONS = {
  crypto: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg>',
  card: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/></svg>',
  exchange: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/></svg>',
  friend: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c2 .7 3.2 2.5 3.5 5.4"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
};

export interface DepositOptions {
  /** Opens Pay on one of its choices (Cash: buy with a card, PayPal or bank). */
  openPay(tab: 'receive' | 'ramp'): void;
}

/** Opens the Deposit sheet. */
export function openDeposit(o: DepositOptions): void {
  const root = el('div', 'wdep');
  let net = '';

  const option = (icon: string, title: string, sub: string, onPick: () => void): HTMLButtonElement => {
    const b = el('button', 'wdep__opt');
    b.type = 'button';
    const text = el('span', 'wdep__opt-text');
    text.append(el('strong', '', title), el('span', '', sub));
    const ic = el('span', 'wdep__opt-icon');
    ic.innerHTML = icon;
    b.append(text, ic);
    b.addEventListener('click', onPick);
    return b;
  };
  const backTo = (label: string, to: () => void): HTMLButtonElement => {
    const b = el('button', 'wdep__back');
    b.type = 'button';
    b.innerHTML = ICONS.back;
    b.append(document.createTextNode(label));
    b.addEventListener('click', to);
    return b;
  };

  // Card or Apple Pay first, opened right here, when card buying is switched on (Crossmint) and an Ethereum-style wallet is connected:
  // the fewest steps from bank money to USDC. Otherwise the menu is as before.
  let cardOn: Awaited<ReturnType<typeof import('./walletCardBuy').cardConfig>> = null;
  void import('./walletCardBuy')
    .then((c) => c.cardConfig())
    .then((cfg) => {
      cardOn = cfg && cfg.on ? cfg : null;
      if (cardOn && root.dataset.screen === 'menu') menu();
    })
    .catch(() => undefined);

  // Circle's card window (USDC on Arc). Null unless it is switched on, and in its sandbox only in a browser that asked for the test.
  let arcOn: Awaited<ReturnType<typeof import('./walletArcOnramp').arcOnrampConfig>> = null;
  let leaveArc: () => void = () => undefined;
  void import('./walletArcOnramp')
    .then((c) => c.arcOnrampConfig())
    .then((cfg) => {
      arcOn = cfg;
      if (arcOn && root.dataset.screen === 'menu') menu();
    })
    .catch(() => undefined);

  function arcCard(): void {
    const wallet = receiveSources()?.evm() ?? null;
    if (!arcOn || !wallet) return menu();
    const cfg = arcOn;
    setInsightTitle(cfg.mode === 'sandbox' ? 'Buy USDC (test)' : 'Buy USDC');
    root.dataset.screen = 'arc';
    const host = el('div');
    root.replaceChildren(backTo('Back', menu), host);
    void import('./walletArcOnramp').then((c) => {
      if (!host.isConnected) return;
      const panel = c.arcOnrampPanel({ wallet, cfg, onArrived: () => window.dispatchEvent(new CustomEvent('aretia:wallet-refresh')) });
      leaveArc = panel.close;
      host.replaceWith(panel.el);
    });
  }

  function card(): void {
    const account = receiveSources()?.evm() ?? null;
    const provider = evmProvider();
    if (!cardOn || !account || !provider) return void (closeInsight(), o.openPay('ramp'));
    setInsightTitle('Card or Apple Pay');
    root.dataset.screen = 'card';
    const host = el('div');
    root.replaceChildren(backTo('Back', menu), host);
    const cfg = cardOn;
    void import('./walletCardBuy').then((c) =>
      host.replaceWith(
        c.cardPanel({
          account,
          provider: provider as never,
          cfg,
          onArrived: () => window.dispatchEvent(new CustomEvent('aretia:wallet-refresh')),
          onClose: menu,
        }),
      ),
    );
  }

  /** From a friend: the person's @username and pay link to share. The quickest first dollars for someone new. */
  function friend(): void {
    setInsightTitle('From a friend');
    root.dataset.screen = 'friend';
    const name = myUsername();
    const body = el('div', 'wdep__friend');
    if (name) {
      body.append(el('p', 'wdep__big', `@${name}`), el('p', 'wdep__fine', 'Anyone on Aretia can pay you with just your username. Share it, or send a friend a GiftCard invite to bring them in.'));
      const share = el('button', 'wapp__btn wapp__btn--primary wdep__wide', typeof navigator.share === 'function' ? 'Share my username' : 'Copy my pay link');
      share.type = 'button';
      share.addEventListener('click', () => {
        const text = `Pay me on Aretia: @${name}`;
        if (typeof navigator.share === 'function') void navigator.share({ title: 'Pay me on Aretia', text, url: `https://aretiafinance.com/pay/${name}` }).catch(() => undefined);
        else void navigator.clipboard?.writeText(`https://aretiafinance.com/pay/${name}`).then(() => (share.textContent = 'Copied'));
      });
      body.append(share);
    } else {
      body.append(el('p', 'wdep__fine', 'Choose your Aretia username and anyone on Aretia can pay you with it.'));
      const go = el('button', 'wapp__btn wapp__btn--primary wdep__wide', 'Choose my username');
      go.type = 'button';
      go.addEventListener('click', () => {
        closeInsight();
        location.hash = '#/giftcard';
      });
      body.append(go);
    }
    root.replaceChildren(backTo('Back', menu), body);
  }

  function menu(): void {
    leaveArc();
    leaveArc = () => undefined;
    setInsightTitle('Deposit with');
    root.dataset.screen = 'menu';
    const canCard = !!cardOn && !!receiveSources()?.evm() && !!evmProvider();
    const canArc = !!arcOn && !!receiveSources()?.evm();
    root.replaceChildren(
      ...(canArc ? [option(ICONS.card, arcOn!.mode === 'sandbox' ? 'Card or Apple Pay (test)' : 'Debit card or Apple Pay', arcOn!.mode === 'sandbox' ? 'Test mode: no real money, test USDC only' : 'Buy USDC on Arc, sent to your wallet', arcCard)] : []),
      ...(canCard ? [option(ICONS.card, 'Card or Apple Pay', 'USDC in your wallet in minutes, from your bank card', card)] : []),
      option(ICONS.crypto, 'Crypto', 'Receive USDC from any wallet, on 7 networks', crypto),
      ...(canCard
        ? []
        : [
            option(ICONS.card, 'Card or PayPal', 'Buy USDC with a debit card, PayPal or a bank transfer', () => {
              closeInsight();
              o.openPay('ramp');
            }),
          ]),
      option(ICONS.friend, 'From a friend', 'Share your @username: friends on Aretia pay you in seconds', friend),
      option(ICONS.exchange, 'Exchanges', 'From Coinbase, Binance, Kraken and others', exchanges),
    );
  }

  function exchanges(): void {
    setInsightTitle('From an exchange');
    const steps = el('ol', 'wdep__steps');
    for (const s of ['Open your exchange and choose Withdraw (or Send) USDC.', 'Pick Arbitrum, Solana or Base as the network: their fees are the lowest.', 'Paste your address for that same network from Crypto here.', 'Confirm. It usually arrives in a few minutes.']) steps.append(el('li', '', s));
    const go = el('button', 'wapp__btn wapp__btn--primary wdep__wide', 'Show my address');
    go.type = 'button';
    go.addEventListener('click', crypto);
    root.replaceChildren(backTo('Back', menu), steps, go, el('p', 'wdep__fine', 'The network you choose on the exchange must be the same one as the address you paste, or the USDC can be lost.'));
  }

  function crypto(): void {
    setInsightTitle('Deposit USDC');
    const src = receiveSources();
    const nets = depositNetworks(src?.solana() ?? null, src?.evm() ?? null);
    if (nets.length === 0) {
      const connect = el('button', 'wapp__btn wapp__btn--primary wdep__wide', 'Connect a wallet');
      connect.type = 'button';
      connect.addEventListener('click', () => {
        closeInsight();
        document.querySelector<HTMLElement>('[data-connect]')?.click();
      });
      root.replaceChildren(backTo('Back', menu), el('p', 'wdep__fine', 'Connect a wallet to see the address to send USDC to.'), connect);
      return;
    }
    if (!nets.some((n) => n.id === net)) net = nets[0]!.id;
    const pick = nets.find((n) => n.id === net)!;
    const chips = el('div', 'wdep__nets');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Network');
    for (const n of nets) {
      const b = el('button', 'wdep__net');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(n.id === net));
      const logo = el('img');
      logo.src = `/assets/chains/${n.id}.png`;
      logo.alt = '';
      logo.width = 20;
      logo.height = 20;
      b.append(logo, el('span', '', n.name));
      b.addEventListener('click', () => {
        if (net === n.id) return;
        net = n.id;
        crypto();
        root.querySelector<HTMLElement>('.wdep__net[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
      });
      chips.append(b);
    }
    const tile = el('div', 'wdep__tile');
    const canvas = el('canvas');
    canvas.width = 200;
    canvas.height = 200;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `QR code of your ${pick.name} address`);
    const mid = el('img', 'wdep__qrlogo');
    mid.src = `/assets/chains/${pick.id}.png`;
    mid.alt = '';
    tile.append(canvas, mid);
    const addr = el('code', 'wdep__addr', pick.address);
    const acts = addressRow(addr, pick.address, { title: `My ${pick.name} address`, text: `Send only USDC on ${pick.name} to: ${pick.address}` });
    const warn = el('p', 'wdep__warn');
    warn.append('Send only ', el('b', '', `USDC on ${pick.name}`), '. Anything else, or USDC on another network, can be lost.');
    const toPerps = el('button', 'wdep__perps', 'Move to Perps');
    toPerps.type = 'button';
    toPerps.addEventListener('click', moveToPerps);
    root.replaceChildren(backTo('Back', menu), chips, tile, acts, warn, el('p', 'wdep__fine', pick.note));
    if (pick.id !== 'hyperliquid') root.append(toPerps);
    void (async () => {
      try {
        const mod = await import('qrcode');
        const toCanvas = mod.toCanvas ?? mod.default.toCanvas;
        await toCanvas(canvas, pick.address, { width: 200, margin: 2, errorCorrectionLevel: 'H', color: { dark: '#111114', light: '#ffffff' } });
      } catch {
        tile.replaceWith(el('p', 'wdep__fine', 'The QR code could not be drawn here. The address below is still correct.'));
      }
    })();
  }

  openInsight({ label: 'Deposit with', el: root });
  menu();
}
