/**
 * Aretia GiftCard inside the wallet (#/giftcard): sign in with an Aretia profile, choose a username, send a USDC gift in six steps,
 * open a received gift and accept or decline it, and see every gift and its history. Black, white and grey only (owner's choice
 * for this product). Built with textContent, never innerHTML. Loaded only when the page is opened.
 *
 * Nothing on this page decides a money status. Every "funded", "accepted", "declined", "cancelled" or "refunded" shown comes from the
 * server, which reads it back from the chain at a confirmed depth (api/_giftcard.ts). The page only asks it to look again.
 */
import { PROFILE_EVENT, ProfileClient, ProfileError, type FoundProfile, type ProfileSession } from '../profile/client.js';
import { checkUsername } from '../profile/username.js';
import { browserStorage } from '../swings/history.js';
import { GiftClient, inviteLink, type InviteView, type GiftView, type GiftStats, type Notice, type SignValues, type GiftEvent } from './client.js';
import { EXPIRY_DAYS, FREE_THEMES, MAX_UNITS, MESSAGE_MAX, MIN_UNITS, type NetworkView, feeOf, TIERS, type Theme, type Tier, formatUsdc, parseUsdc, tierOf } from './networks.js';
import { evmTransfer, evmAction, evmApprove, evmCreate, solActionAccounts, solActionData, solCreateAccounts, solCreateData, type GiftAction } from './txs.js';
import { installGiftStyles } from './styles.js';
import { appHash } from '../scripts/walletRoute';

type Props = { class?: string; text?: string; attrs?: Record<string, string> };
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props.class) e.className = props.class;
  if (props.text !== undefined) e.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
const btn = (text: string, cls: string, on: () => void, attrs: Record<string, string> = {}): HTMLButtonElement => {
  const b = el('button', { class: cls, text, attrs: { type: 'button', ...attrs } });
  b.addEventListener('click', on);
  return b;
};
const svg = (d: string, size = 20): SVGSVGElement => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  for (const part of d.split('|')) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', part);
    s.append(p);
  }
  return s;
};
const ICON = {
  gift: 'M20 12v9H4v-9|M2 7h20v5H2z|M12 22V7|M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z|M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9|M10.3 21a1.94 1.94 0 0 0 3.4 0',
  send: 'M22 2L11 13|M22 2l-7 20-4-9-9-4 20-7z',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2|M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  back: 'M15 18l-6-6 6-6',
  check: 'M20 6L9 17l-5-5',
  x: 'M18 6L6 18|M6 6l12 12',
  ext: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6|M15 3h6v6|M10 14L21 3',
};
const THEME_LABEL: Record<Theme, string> = { classic: 'Classic', celebration: 'Celebration', birthday: 'Birthday', 'thank-you': 'Thank You', congratulations: 'Congratulations', love: 'Love', festive: 'Festive', minimal: 'Minimal', silver: 'Silver', jade: 'Jade', sapphire: 'Sapphire', ruby: 'Ruby', platinum: 'Platinum', gold: 'Gold', diamond: 'Diamond' };
const GEM = 'M6 3h12l4 6-10 13L2 9z|M11 3L8 9l4 13 4-13-3-6|M2 9h20';
const THEME_MARK: Record<Theme, string> = {
  classic: ICON.gift,
  celebration: 'M5.8 11.3L2 22l10.7-3.8|M4 3h.01|M22 8h.01|M15 2h.01|M22 20h.01|M22 2l-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10|M22 13l-.82-.33c-.86-.34-1.82.2-1.98 1.11-.11.7-.72 1.22-1.43 1.22H17|M11 2l.33.82c.34.86-.2 1.82-1.11 1.98-.7.1-1.22.72-1.22 1.43V7',
  birthday: 'M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8|M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1|M2 21h20|M7 8v3|M12 8v3|M17 8v3|M7 4h.01|M12 4h.01|M17 4h.01',
  'thank-you': 'M7 10v12|M15 5.88L14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88z',
  congratulations: 'M6 9H4.5a2.5 2.5 0 0 1 0-5H6|M18 9h1.5a2.5 2.5 0 0 0 0-5H18|M4 22h16|M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22|M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22|M18 2H6v7a6 6 0 0 0 12 0V2z',
  love: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z',
  festive: 'M12 2l3 6-3-1-3 1z|M12 7l5 8h-10z|M12 13l6 7H6z|M12 20v2',
  minimal: 'M4 12h16',
  silver: 'M20 12v9H4v-9|M2 7h20v5H2z|M12 22V7|M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z|M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z',
  jade: 'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10z|M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12',
  sapphire: GEM,
  ruby: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z',
  platinum: 'M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5-6.5 4.5 2-7.5L2 9h7z',
  gold: 'M2 6l4 12h12l4-12-6 5-4-7-4 7z|M6 21h12',
  diamond: GEM,
};
const STATUS_LABEL: Record<string, string> = { funding: 'Confirming', pending: 'Pending', expired: 'Expired', redeemed: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', refunded: 'Refunded', failed: 'Failed' };
const EVENT_LABEL: Record<string, string> = { created: 'Gift created', funded: 'Gift funded', accepted: 'Gift accepted and redeemed', declined: 'Gift declined', cancelled: 'Gift cancelled', refunded: 'Gift refunded', expired: 'Gift expired', failed: 'Transaction failed' };
const short = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const who = (p: { username: string | null; displayName: string | null; address?: string }): string => p.displayName || (p.username ? `@${p.username}` : short(p.address ?? ''));
const dateText = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeText = (ms: number): string => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const initials = (p: { username: string | null; displayName: string | null }): string => (p.displayName || p.username || '?').replace(/^@/, '').slice(0, 2).toUpperCase();

/** The gift as a card: theme, amount, message, from/to. The visual of the whole product. */
export function giftCardVisual(g: { theme: Theme; amount: string; message: string; from: string; to: string; network: string }, size: 'lg' | 'sm' = 'lg'): HTMLElement {
  return el('div', { class: `gc-card gc-card--${g.theme} gc-card--${size}`, attrs: { role: 'img', 'aria-label': `${THEME_LABEL[g.theme]} gift card, $${g.amount} USDC, from ${g.from} to ${g.to}` } },
    el('div', { class: 'gc-card__top' }, el('span', { class: 'gc-card__brand', text: tierOf(g.theme) ? `ARETIA · ${tierOf(g.theme)!.name.toUpperCase()}` : 'ARETIA GIFTCARD' }), el('span', { class: 'gc-card__mark' }, svg(THEME_MARK[g.theme], size === 'lg' ? 26 : 18))),
    el('div', { class: 'gc-card__amount' }, el('span', { text: `$${g.amount}` }), el('small', { text: 'USDC' })),
    size === 'lg' && g.message ? el('p', { class: 'gc-card__msg', text: g.message }) : '',
    el('div', { class: 'gc-card__foot' }, el('span', { text: `From ${g.from}` }), el('span', { text: g.network })),
  );
}

interface Draft {
  recipient: FoundProfile | null;
  amountText: string;
  network: NetworkView | null;
  senderAddress: string | null;
  balance: bigint | null;
  fee: string | null;
  /** On Arc (fees are paid in USDC): the sender's own network fee, and a little USDC for a recipient who has none to accept with. */
  gasUnits: bigint;
  tipUnits: bigint;
  theme: Theme;
  /** Set when the gift was picked from the card shop: amount and design are fixed. */
  tier: Tier | null;
  message: string;
  expiryDays: number;
  understood: boolean;
  /** Sending the gift an invite promised: the invite is marked done once the gift is on its way. */
  inviteCode?: string;
}
/** Networks whose network fee is paid in USDC (Arc). */
const gasInUsdc = (n: NetworkView): boolean => n.addParams?.nativeCurrency.symbol === 'USDC';
/** What a recipient with no USDC on Arc is given to accept with: $0.02 covers several accepts at today's fees. */
const RECIPIENT_GAS_UNITS = 20_000n;
const freshDraft = (): Draft => ({ recipient: null, amountText: '', network: null, senderAddress: null, balance: null, fee: null, gasUnits: 0n, tipUnits: 0n, theme: 'classic', tier: null, message: '', expiryDays: 90, understood: false });

type Screen = { kind: 'invite' } | { kind: 'invited'; invite: InviteView } | { kind: 'claimed'; invite: InviteView } | { kind: 'home' } | { kind: 'send'; step: number } | { kind: 'progress' } | { kind: 'sent'; gift: GiftView } | { kind: 'gift'; id: string } | { kind: 'notices' };
type Tab = 'overview' | 'sent' | 'received' | 'history';

export function initGiftCard(root: HTMLElement): { onShow(hash: string): void } {
  installGiftStyles();
  const profiles = new ProfileClient(browserStorage());
  let session: ProfileSession | null = profiles.saved();
  const api = new GiftClient(() => session?.token ?? null);
  let networks: NetworkView[] = [];
  /** The largest gift allowed now, as the server reports it. */
  const maxUnits = (): bigint => (networks[0]?.maxUnits ? BigInt(networks[0].maxUnits) : MAX_UNITS);
  const maxUsd = (): string => Number(maxUnits() / 1_000_000n).toLocaleString('en-US');
  let screen: Screen = { kind: 'home' };
  let tab: Tab = 'overview';
  let filter = 'all';
  let stats: GiftStats | null = null;
  let list: GiftView[] | null = null;
  let next: number | null = null;
  let unread = 0;
  let draft = freshDraft();
  let invites: InviteView[] | null = null;
  /** An invite link this visitor opened (kept on the device until it is claimed), and what it says. */
  const INVITE_KEY = 'aretia-gift-invite';
  let pendingInvite: string | null = (() => {
    try {
      return localStorage.getItem(INVITE_KEY);
    } catch {
      return null;
    }
  })();
  let pendingView: InviteView | null = null;
  let claiming = false;
  const forgetInvite = (): void => {
    pendingInvite = null;
    pendingView = null;
    try {
      localStorage.removeItem(INVITE_KEY);
    } catch {
      // nothing kept
    }
  };
  let error: string | null = null;
  let busy = false;
  const progress: { label: string; state: 'todo' | 'doing' | 'done' | 'failed' }[] = [];
  let progressNote = '';

  const shell = el('div', { class: 'gc', attrs: { 'aria-live': 'polite' } });
  root.replaceChildren(shell);

  const go = (s: Screen): void => {
    screen = s;
    error = null;
    if (s.kind === 'gift') history.replaceState(null, '', `#/giftcard/${s.id}`);
    else if (appHash().startsWith('#/giftcard/')) history.replaceState(null, '', '#/giftcard');
    draw();
    shell.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const fail = (e: unknown): void => {
    error = e instanceof Error ? e.message : 'Something went wrong. Try again.';
    if (e instanceof ProfileError && e.status === 401) session = null;
    busy = false;
    draw();
  };

  // ---- data ----------------------------------------------------------------------------------------------------------------
  async function loadHome(): Promise<void> {
    if (!session) return;
    try {
      const box = tab === 'sent' ? 'sent' : tab === 'received' ? 'received' : 'all';
      const status = tab === 'history' ? filter : tab === 'overview' ? 'all' : 'all';
      const [s, l, n] = await Promise.all([api.stats(), api.list(box, status), api.notifications()]);
      void api.invites().then((r) => { invites = r.invites; if (screen.kind === 'home') draw(); }).catch(() => undefined);
      stats = s;
      list = tab === 'overview' ? l.gifts.slice(0, 6) : l.gifts;
      next = tab === 'overview' ? null : l.next;
      unread = n.unread;
      try {
        localStorage.setItem('aretia-giftcard-cache-v1', JSON.stringify({ stats: s, list: list.slice(0, 20), at: Date.now() }));
      } catch {
        // not cached
      }
    } catch (e) {
      // Offline: the last list this device saw, clearly marked.
      try {
        const c = JSON.parse(localStorage.getItem('aretia-giftcard-cache-v1') ?? 'null') as { stats: GiftStats; list: GiftView[]; at: number } | null;
        if (c && !stats) {
          stats = c.stats;
          list = c.list;
          error = `Showing what this device saw on ${timeText(c.at)}. ${(e as Error).message}`;
        } else fail(e);
      } catch {
        fail(e);
      }
    }
    draw();
  }
  async function more(): Promise<void> {
    if (!next) return;
    const box = tab === 'sent' ? 'sent' : tab === 'received' ? 'received' : 'all';
    try {
      const l = await api.list(box, tab === 'history' ? filter : 'all', next);
      list = [...(list ?? []), ...l.gifts];
      next = l.next;
      draw();
    } catch (e) {
      fail(e);
    }
  }

  // ---- sign-in and username ------------------------------------------------------------------------------------------------
  async function signInWith(make: () => Promise<{ family: 'evm' | 'solana'; address: string; sign(m: string): Promise<string> }>, link = false): Promise<void> {
    busy = true;
    error = null;
    draw();
    try {
      const signer = await make();
      const s = await profiles.signIn(signer, link);
      session = s;
      busy = false;
      await loadHome();
      if (draft.tier && session.profile.username) go({ kind: 'send', step: 1 });
    } catch (e) {
      fail(e);
    }
  }
  /** One automatic attempt per visit with the wallet Aretia is already signed in with; a button after that. */
  let autoTried = false;
  let profileWatch = false;
  /** Wallets already added automatically once this visit (a refusal shows a button instead of asking again). */
  const linkTried = new Set<string>();
  async function signInBox(): Promise<HTMLElement> {
    const box = el('div', { class: 'gc-wallets' });
    const w = await import('./wallet.js');
    const c = w.connectedSigner();
    if (!c) {
      box.append(el('p', { class: 'gc-muted', text: 'Sign in to Aretia with your wallet or email first. GiftCard uses the same account.' }), btn('Sign in to Aretia', 'gc-btn gc-btn--solid', () => w.openConnect()));
      // After a refresh the wallet Aretia is signed in with reconnects a moment later: as soon as it is back, GiftCard uses it,
      // without asking the person to sign in again.
      const watch = window.setInterval(() => {
        if (!box.isConnected && watchStarted) return window.clearInterval(watch);
        watchStarted = true;
        if (w.connectedSigner()) {
          window.clearInterval(watch);
          draw();
        }
      }, 700);
      let watchStarted = false;
      return box;
    }
    if (!autoTried) {
      autoTried = true;
      box.append(el('p', { class: 'gc-muted', text: 'Opening GiftCard…' }));
      void signInWith(async () => c);
      return box;
    }
    box.append(el('p', { class: 'gc-muted', text: `Signed in to Aretia as ${short(c.address)}. Your wallet did not confirm; try again to open GiftCard.` }), btn('Try again', 'gc-btn gc-btn--solid', () => void signInWith(async () => c)));
    return box;
  }
  /** The card shop: one fixed-value card per tier. Picking one starts a gift with that amount and design. */
  function cardShop(): HTMLElement {
    const grid = el('div', { class: 'gc-shop__grid' });
    for (const t of TIERS) {
      const locked = BigInt(t.usd) * 1_000_000n > maxUnits();
      const b = btn('', 'gc-shop__item' + (locked ? ' gc-shop__item--locked' : ''), () => { if (!locked) pickTier(t); }, { 'aria-label': `${t.name} card, $${t.usd.toLocaleString('en-US')} USDC${locked ? ', not available yet' : ''}` });
      if (locked) b.disabled = true;
      b.append(
        giftCardVisual({ theme: t.theme, amount: t.usd.toLocaleString('en-US'), message: '', from: 'you', to: 'them', network: 'USDC' }, 'sm'),
        el('span', { class: 'gc-shop__meta' }, el('span', {}, el('strong', { text: t.name }), el('small', { text: t.line })), el('span', { class: 'gc-shop__price', text: locked ? 'Soon' : `$${t.usd.toLocaleString('en-US')}` })),
      );
      grid.append(b);
    }
    // Last: any amount the person chooses, with any of the everyday designs.
    const any = btn('', 'gc-shop__item', () => pickCustom(), { 'aria-label': `Your amount: any gift from $1 to $${maxUsd()} USDC` });
    any.append(
      el('div', { class: 'gc-card gc-card--sm gc-card--custom' },
        el('div', { class: 'gc-card__top' }, el('span', { class: 'gc-card__brand', text: 'ARETIA · YOUR AMOUNT' }), el('span', { class: 'gc-card__mark' }, svg('M12 5v14|M5 12h14', 18))),
        el('div', { class: 'gc-card__amount' }, el('span', { text: '$ ___' }), el('small', { text: 'USDC' })),
        el('div', { class: 'gc-card__foot' }, el('span', { text: 'You choose' }), el('span', { text: `$1 to $${maxUsd()}` }))),
      el('span', { class: 'gc-shop__meta' }, el('span', {}, el('strong', { text: 'Your amount' }), el('small', { text: 'Any amount, any design' })), el('span', { class: 'gc-shop__price', text: 'Custom' })),
    );
    grid.append(any);
    return el('section', { class: 'gc-shop', attrs: { 'aria-label': 'Choose a card' } },
      el('div', { class: 'gc-shop__head' }, el('h2', { class: 'gc-h2', text: 'Choose a card' }), el('small', { class: 'gc-muted', text: maxUnits() < MAX_UNITS ? `Gifts up to $${maxUsd()} for now.` : 'Fixed cards from $100 to $10,000 USDC, or choose your own amount.' })),
      grid);
  }
  function pickCustom(): void {
    draft = freshDraft();
    if (session?.profile.username) go({ kind: 'send', step: 1 });
    else {
      error = 'Sign in to send a gift.';
      draw();
    }
  }
  function pickTier(t: Tier): void {
    draft = freshDraft();
    draft.tier = t;
    draft.theme = t.theme;
    draft.amountText = String(t.usd);
    if (session?.profile.username) go({ kind: 'send', step: 1 });
    else {
      error = `Sign in to send the ${t.name} card.`;
      draw();
    }
  }

  function drawSignedOut(): void {
    const opts = el('div', {});
    shell.append(
      el('section', { class: 'gc-hero' },
        el('div', { class: 'gc-hero__art', attrs: { 'aria-hidden': 'true' } },
          el('div', { class: 'gc-hero__back gc-hero__back--2' }, giftCardVisual({ theme: 'diamond', amount: '10,000', message: '', from: 'you', to: 'a friend', network: 'USDC' })),
          el('div', { class: 'gc-hero__back gc-hero__back--1' }, giftCardVisual({ theme: 'gold', amount: '5,000', message: '', from: 'you', to: 'a friend', network: 'USDC' })),
          el('div', { class: 'gc-hero__front' }, giftCardVisual({ theme: 'celebration', amount: '100.00', message: '', from: 'you', to: 'a friend', network: 'USDC' }))),
        el('div', { class: 'gc-hero__text' },
          el('span', { class: 'gc-kicker', text: 'ARETIA GIFTCARD' }),
          el('h2', { class: 'gc-h1', text: 'Give digital value. Instantly.' }),
          el('p', { class: 'gc-lead', text: 'Send and receive USDC-backed gifts directly through Aretia. It uses your Aretia account: no separate sign-up.' }),
          opts),
      ),
      cardShop(),
    );
    void signInBox().then((b) => opts.replaceChildren(b));
  }

  function drawUsername(): void {
    const input = el('input', { class: 'gc-input', attrs: { placeholder: 'yourname', maxlength: '20', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Username' } });
    const hint = el('p', { class: 'gc-hint', text: '3 to 20 letters, numbers or underscores. People find you by it to send you gifts.' });
    const save = btn('Choose username', 'gc-btn gc-btn--solid', async () => {
      const c = checkUsername(input.value);
      if (!c.ok) {
        hint.textContent = c.reason;
        return;
      }
      try {
        busy = true;
        const p = await profiles.setUsername(session!, c.username);
        session = { ...session!, profile: p };
        busy = false;
        await loadHome();
      } catch (e) {
        fail(e);
      }
    });
    input.addEventListener('input', () => {
      const c = checkUsername(input.value);
      hint.textContent = input.value === '' ? '3 to 20 letters, numbers or underscores.' : c.ok ? `You will be @${c.username}` : c.reason;
    });
    shell.append(el('section', { class: 'gc-panel' }, el('h2', { class: 'gc-h2', text: 'Choose your Aretia username' }), el('div', { class: 'gc-at' }, el('span', { text: '@' }), input), hint, save));
  }

  // ---- home ---------------------------------------------------------------------------------------------------------------
  function drawHeader(): void {
    const bell = btn('', 'gc-icon-btn', () => go({ kind: 'notices' }), { 'aria-label': unread ? `Notifications, ${unread} unread` : 'Notifications' });
    bell.append(svg(ICON.bell));
    if (unread) bell.append(el('span', { class: 'gc-dot', text: String(Math.min(unread, 99)) }));
    shell.append(el('header', { class: 'gc-head' },
      el('span', { class: 'gc-head__icon' }, svg(ICON.gift, 22)),
      el('div', {}, el('h1', { class: 'gc-h1', text: 'GiftCard' }), el('p', { class: 'gc-sub', text: "Make someone's day with a gift of digital value." })),
      bell,
    ));
  }

  function giftRow(g: GiftView): HTMLElement {
    const other = g.role === 'sender' ? `To ${who(g.recipient)}` : `From ${who(g.sender)}`;
    const row = btn('', 'gc-row', () => go({ kind: 'gift', id: g.id }));
    row.append(
      el('span', { class: 'gc-avatar', text: initials(g.role === 'sender' ? g.recipient : g.sender) }),
      el('span', { class: 'gc-row__main' }, el('strong', { text: other }), el('small', { text: `${g.networkName} · ${dateText(g.createdAt)}` })),
      el('span', { class: 'gc-row__end' }, el('strong', { text: `${g.role === 'sender' ? '−' : '+'}$${g.amount}` }), el('span', { class: `gc-pill gc-pill--${g.status}`, text: STATUS_LABEL[g.status] ?? g.status })),
    );
    if (g.role === 'recipient' && g.status === 'pending' && !g.seen) row.classList.add('gc-row--new');
    return row;
  }

  function drawHome(): void {
    drawHeader();
    const top = el('div', { class: 'gc-top' });
    shell.append(top);
    top.append(el('div', { class: 'gc-actions' },
      (() => {
        const b = btn('', 'gc-action gc-action--dark', () => {
          if (draft.tier) draft = freshDraft();
          go({ kind: 'send', step: 1 });
        });
        b.append(svg(ICON.send, 22), el('strong', { text: 'Send a Gift' }), el('small', { text: 'Lock USDC for someone on Aretia' }));
        return b;
      })(),
      (() => {
        const b = btn('', 'gc-action', () => {
          tab = 'received';
          void loadHome();
        });
        b.append(svg(ICON.inbox, 22), el('strong', { text: 'Redeem a Gift' }), el('small', { text: stats?.unseen ? `${stats.unseen} waiting for you` : 'Open gifts sent to you' }));
        return b;
      })(),
    ));
    const stat = (label: string, value: string): HTMLElement => el('div', { class: 'gc-stat' }, el('span', { text: value }), el('small', { text: label }));
    const statsBox = el('div', { class: 'gc-top__stats' });
    top.append(statsBox);
    statsBox.append(stats
      ? el('section', { class: 'gc-stats', attrs: { 'aria-label': 'Overview' } }, stat('Gifts sent', String(stats.sent)), stat('Gifts received', String(stats.received)), stat('Pending', String(stats.pending)), stat('USDC sent', `$${stats.sentUsdc}`), stat('USDC received', `$${stats.receivedUsdc}`))
      : el('section', { class: 'gc-stats gc-skel' }, ...[1, 2, 3, 4, 5].map(() => el('div', { class: 'gc-stat' }))));
    if (stats) statsBox.append(el('p', { class: 'gc-fine', text: stats.basis }));
    shell.append(cardShop());
    shell.append(invitesBox());

    const tabs = el('div', { class: 'gc-tabs', attrs: { role: 'tablist' } });
    for (const t of ['overview', 'sent', 'received', 'history'] as Tab[]) {
      tabs.append(btn(t[0]!.toUpperCase() + t.slice(1), 'gc-tab', () => {
        tab = t;
        list = null;
        draw();
        void loadHome();
      }, { role: 'tab', 'aria-selected': String(tab === t) }));
    }
    shell.append(el('h2', { class: 'gc-h2 gc-section-title', text: 'Your gifts' }), tabs);
    if (tab === 'history') {
      const chips = el('div', { class: 'gc-chips' });
      for (const f of ['all', 'pending', 'accepted', 'redeemed', 'declined', 'refunded', 'expired', 'cancelled']) {
        chips.append(btn(f[0]!.toUpperCase() + f.slice(1), 'gc-chip', () => {
          filter = f;
          list = null;
          draw();
          void loadHome();
        }, { 'aria-pressed': String(filter === f) }));
      }
      shell.append(chips);
    }
    const box = el('div', { class: 'gc-list' });
    if (list === null) for (let i = 0; i < 3; i++) box.append(el('div', { class: 'gc-row gc-skel' }));
    else if (list.length === 0) box.append(el('div', { class: 'gc-empty' }, svg(ICON.gift, 28), el('p', { text: tab === 'received' ? 'No gifts yet. When someone sends you one, it appears here.' : tab === 'sent' ? 'You have not sent a gift yet.' : 'Nothing here yet.' })));
    else for (const g of list) box.append(giftRow(g));
    shell.append(box);
    if (next) shell.append(btn('Show more', 'gc-btn gc-btn--line', () => void more()));
  }

  // ---- notifications -----------------------------------------------------------------------------------------------------
  function drawNotices(): void {
    const head = el('div', { class: 'gc-bar' }, backBtn(() => go({ kind: 'home' })), el('h2', { class: 'gc-h2', text: 'Notifications' }));
    const box = el('div', { class: 'gc-list' }, el('div', { class: 'gc-row gc-skel' }));
    shell.append(head, box);
    void api.notifications().then(async ({ items }) => {
      box.replaceChildren(...(items.length ? items.map((n: Notice) => {
        const r = btn('', `gc-row${n.readAt ? '' : ' gc-row--new'}`, () => go({ kind: 'gift', id: n.giftId }));
        r.append(el('span', { class: 'gc-avatar' }, svg(ICON.gift, 16)), el('span', { class: 'gc-row__main' }, el('strong', { text: n.title }), el('small', { text: `${n.body} · ${timeText(n.createdAt)}` })));
        return r;
      }) : [el('div', { class: 'gc-empty' }, el('p', { text: 'No notifications yet.' }))]));
      if (items.some((n) => !n.readAt)) {
        await api.read('all').catch(() => undefined);
        unread = 0;
      }
    }).catch(fail);
  }

  // ---- send -------------------------------------------------------------------------------------------------------------
  const backBtn = (on: () => void): HTMLButtonElement => {
    const b = btn('', 'gc-icon-btn', on, { 'aria-label': 'Back' });
    b.append(svg(ICON.back));
    return b;
  };
  const STEP_NAMES = ['Recipient', 'Amount', 'Wallet', 'Personalise', 'Expiry', 'Review'];
  function stepper(step: number): HTMLElement {
    return el('ol', { class: 'gc-steps', attrs: { 'aria-label': `Step ${step} of 6` } }, ...STEP_NAMES.map((n, i) => el('li', { class: i + 1 < step ? 'done' : i + 1 === step ? 'now' : '', text: n })));
  }
  const nextBtn = (label: string, ok: boolean, on: () => void): HTMLButtonElement => {
    const b = btn(label, 'gc-btn gc-btn--solid gc-next', on);
    b.disabled = !ok || busy;
    return b;
  };
  const units = (): bigint | null => parseUsdc(draft.amountText);

  function drawSend(step: number): void {
    shell.append(el('div', { class: 'gc-bar' }, backBtn(() => (step === 1 ? go({ kind: 'home' }) : go({ kind: 'send', step: step - 1 }))), el('h2', { class: 'gc-h2', text: 'Send a Gift' })), stepper(step));
    const body = el('section', { class: 'gc-panel' });
    shell.append(body);
    if (step === 1) stepRecipient(body);
    if (step === 2) stepAmount(body);
    if (step === 3) stepNetwork(body);
    if (step === 4) stepTheme(body);
    if (step === 5) stepExpiry(body);
    if (step === 6) stepReview(body);
  }

  function stepRecipient(body: HTMLElement): void {
    const input = el('input', { class: 'gc-input', attrs: { placeholder: 'Username or wallet address', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Find a person' } });
    const results = el('div', { class: 'gc-list' });
    const pick = (p: FoundProfile): void => {
      draft.recipient = p;
      go({ kind: 'send', step: 2 });
    };
    const show = (found: FoundProfile[], empty: string): void => {
      results.replaceChildren(...(found.length ? found.map((p) => {
        const r = btn('', 'gc-row', () => pick(p));
        r.disabled = p.self || !p.username;
        r.append(el('span', { class: 'gc-avatar', text: initials(p) }), el('span', { class: 'gc-row__main' }, el('strong', { text: p.username ? `@${p.username}` : short(p.wallets[0]?.address ?? '') }), el('small', { text: p.self ? 'This is you' : !p.username ? 'Has not chosen a username yet' : p.displayName || `${p.wallets.length} wallet${p.wallets.length === 1 ? '' : 's'} on Aretia` })));
        return r;
      }) : [el('p', { class: 'gc-muted', text: empty })]));
    };
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) return void results.replaceChildren();
      timer = window.setTimeout(() => {
        profiles.lookup(session!, q).then((r) => show(r, 'No Aretia user found. Send them an invite link below.')).catch((e) => show([], (e as Error).message));
      }, 250);
    });
    const inviteCard = btn('', 'gc-invite-cta', () => go({ kind: 'invite' }));
    inviteCard.append(svg(ICON.gift, 22), el('span', { class: 'gc-row__main' }, el('strong', { text: 'Not on Aretia yet? Send an invite' }), el('small', { text: 'Share a link. They create a free wallet, claim it, and you send the gift. Nothing is locked until then.' })));
    body.append(el('h3', { class: 'gc-h3', text: 'Who is it for?' }), input, results, inviteCard);
    // People sent to before, from the confirmed list.
    void api.list('sent').then(({ gifts }) => {
      const seen = new Set<string>();
      const recent = gifts.filter((g) => g.recipient.username && !seen.has(g.recipient.username) && seen.add(g.recipient.username)).slice(0, 5);
      if (recent.length && !input.value) {
        body.append(el('h3', { class: 'gc-h3', text: 'Recent' }), el('div', { class: 'gc-list' }, ...recent.map((g) => btn(`@${g.recipient.username}`, 'gc-chip', () => {
          input.value = `@${g.recipient.username}`;
          input.dispatchEvent(new Event('input'));
        }))));
      }
    }).catch(() => undefined);
    input.focus();
  }

  function stepAmount(body: HTMLElement): void {
    if (draft.tier) {
      const t = draft.tier;
      body.append(
        el('h3', { class: 'gc-h3', text: `${t.name} card` }),
        el('div', { class: 'gc-preview' }, giftCardVisual({ theme: t.theme, amount: t.usd.toLocaleString('en-US'), message: '', from: `@${session!.profile.username}`, to: `@${draft.recipient?.username}`, network: 'USDC' })),
        el('p', { class: 'gc-hint', text: `$${t.usd.toLocaleString('en-US')} USDC to @${draft.recipient?.username}. The ${t.name} design comes with this amount.` }),
        btn('Choose another amount', 'gc-btn gc-btn--line', () => {
          draft.tier = null;
          draft.theme = 'classic';
          go({ kind: 'send', step: 2 });
        }),
        nextBtn('Continue', true, () => go({ kind: 'send', step: 3 })),
      );
      return;
    }
    const input = el('input', { class: 'gc-amount', attrs: { inputmode: 'decimal', placeholder: '0.00', 'aria-label': 'Amount in USDC', value: draft.amountText } });
    const note = el('p', { class: 'gc-hint' });
    const cont = nextBtn('Continue', false, () => go({ kind: 'send', step: 3 }));
    const check = (): void => {
      const u = units();
      const ok = u !== null && u >= MIN_UNITS && u <= maxUnits();
      note.textContent = draft.amountText === '' ? `Between $${formatUsdc(MIN_UNITS)} and $${formatUsdc(maxUnits())} USDC.` : ok ? `$${formatUsdc(u!)} USDC to @${draft.recipient?.username}` : `Enter between $${formatUsdc(MIN_UNITS)} and $${formatUsdc(maxUnits())}, at most 6 decimal places.`;
      cont.disabled = !ok;
    };
    input.addEventListener('input', () => {
      draft.amountText = input.value.replace(/[^\d.]/g, '');
      check();
    });
    const quick = el('div', { class: 'gc-chips' });
    for (const v of [5, 10, 25, 50, 100, 250, 500]) quick.append(btn(`$${v}`, 'gc-chip', () => {
      draft.amountText = String(v);
      input.value = draft.amountText;
      check();
    }, { 'aria-pressed': String(draft.amountText === String(v)) }));
    quick.append(btn('Custom', 'gc-chip', () => input.focus()));
    body.append(el('h3', { class: 'gc-h3', text: 'How much?' }), el('div', { class: 'gc-amount-row' }, el('span', { text: '$' }), input, el('small', { text: 'USDC' })), quick, note, cont);
    check();
    input.focus();
  }

  function stepNetwork(body: HTMLElement): void {
    const usable = networks.filter((n) => n.enabled);
    const canReceive = (n: NetworkView): boolean => Boolean(draft.recipient?.wallets.some((w) => w.network === n.family));
    // One network (Arc): nothing to choose. It is picked for the person, and only the wallet paying is shown.
    if (usable.length === 1) {
      const only = usable[0]!;
      if (!canReceive(only)) {
        body.append(
          el('h3', { class: 'gc-h3', text: 'Paying from' }),
          el('p', { class: 'gc-error', text: `@${draft.recipient?.username} has no ${only.name}-ready wallet on Aretia yet.` }),
          el('p', { class: 'gc-hint', text: `${only.name} uses Ethereum-style addresses, and @${draft.recipient?.username} has only signed in with a Solana wallet. Send them an invite link instead: they open it, sign in with their email (which gives them a wallet that works on ${only.name}), and you send the gift as soon as they claim it.` }),
          nextBtn('Send an invite link instead', true, () => go({ kind: 'invite' })),
        );
        return;
      }
      if (draft.network?.key !== only.key) {
        draft.network = only;
        draft.senderAddress = null;
        draft.balance = null;
      }
    }
    body.append(el('h3', { class: 'gc-h3', text: usable.length === 1 ? 'Paying from' : 'Which network?' }), el('p', { class: 'gc-hint', text: usable.length === 1 ? `Gifts are sent in USDC on ${usable[0]!.name}, Circle's network, where the network fee is also paid in USDC (a fraction of a cent).` : 'Only native USDC issued by Circle. The gift stays on this network: it is accepted here too.' }));
    const grid = el('div', { class: 'gc-nets' });
    for (const n of networks) {
      const has = draft.recipient?.wallets.some((w) => w.network === n.family);
      const b = btn('', 'gc-net', () => {
        draft.network = n;
        draft.senderAddress = null;
        draft.balance = null;
        go({ kind: 'send', step: 3 });
      }, { 'aria-pressed': String(draft.network?.key === n.key) });
      b.disabled = !n.enabled || !has;
      b.append(el('strong', { text: n.name }), el('small', { text: !n.enabled ? (n.reason ?? 'Not available') : !has ? `@${draft.recipient?.username} has no ${n.family === 'evm' ? 'Ethereum-style' : 'Solana'} wallet on Aretia` : n.testnet ? 'Test network' : 'Available' }));
      grid.append(b);
    }
    if (usable.length !== 1) body.append(grid);
    if (!draft.network) return;
    const n = draft.network;
    const wallet = el('div', { class: 'gc-walletbox' });
    body.append(...(usable.length === 1 ? [] : [el('h3', { class: 'gc-h3', text: 'Paying from' })]), wallet);
    const cont = nextBtn('Continue', false, () => go({ kind: 'send', step: 4 }));
    body.append(cont);
    const mineOnFamily = (session?.profile.wallets ?? []).filter((w) => w.network === n.family).map((w) => (n.family === 'evm' ? w.address.toLowerCase() : w.address));
    /** After a top-up: read the balance again a few times, as it lands a moment after the move says it arrived. */
    const settleSoon = async (address: string): Promise<void> => {
      for (const ms of [0, 4000, 8000, 15000]) {
        await new Promise((r) => setTimeout(r, ms));
        if (!wallet.isConnected) return;
        await settle(address);
        if (!cont.disabled) return;
      }
    };
    const settle = async (address: string): Promise<void> => {
      const norm = n.family === 'evm' ? address.toLowerCase() : address;
      if (!mineOnFamily.includes(norm)) {
        // Owner, 2026-12-20: a wallet the person is signed in with is added to their profile without a button. Its own signer is used
        // (the Solana one used to be picked first, so an Ethereum-style wallet was refused). A button shows only if the wallet refused.
        const link = async (): Promise<void> => {
          const w = await import('./wallet.js');
          const signer = w.connectedSigner(n.family);
          const same = signer && (n.family === 'evm' ? signer.address.toLowerCase() === norm : signer.address === norm);
          if (!signer || !same) return fail(new Error(`Connect ${short(address)} in your wallet, then try again.`));
          await signInWith(async () => signer, true);
          if (session && (session.profile.wallets ?? []).some((x) => (n.family === 'evm' ? x.address.toLowerCase() : x.address) === norm)) go({ kind: 'send', step: 3 });
        };
        if (!linkTried.has(norm)) {
          linkTried.add(norm);
          wallet.replaceChildren(el('p', { class: 'gc-muted', text: `Adding ${short(address)} to your Aretia profile…` }));
          void link();
          return;
        }
        wallet.replaceChildren(el('p', { class: 'gc-muted', text: `${short(address)} is not on your Aretia profile yet.` }), btn('Try again', 'gc-btn gc-btn--line', () => void link()));
        return;
      }
      draft.senderAddress = address;
      wallet.replaceChildren(el('p', {}, el('strong', { text: short(address) }), ' · checking your USDC…'));
      try {
        const w = await import('./wallet.js');
        draft.balance = n.family === 'evm' ? await w.evmUsdcBalance(n, address) : await w.solUsdcBalance(n, address);
        const fee = n.family === 'evm' ? await w.evmFeeWei(n, 180_000n) : null;
        const usdcGas = gasInUsdc(n);
        draft.fee = n.family === 'evm' ? (fee === null ? 'Shown by your wallet' : usdcGas ? `About $${(Number(fee) / 1e18).toFixed(3)} in USDC` : `About ${(Number(fee) / 1e18).toPrecision(2)} in network coin (approval + gift)`) : 'About 0.003 SOL (record and vault rent, mostly returned when the gift ends)';
        // On Arc the network fee comes out of the same USDC: keep room for it (with margin), and give a recipient with no USDC on
        // Arc a little, so they can accept without first finding USDC themselves.
        draft.gasUnits = usdcGas ? ((fee ?? 5_000_000_000_000_000n) * 3n) / 1_000_000_000_000n + 1n : 0n;
        draft.tipUnits = 0n;
        if (usdcGas) {
          const rw = draft.recipient!.wallets.find((x) => x.network === n.family)!;
          const theirs = await w.evmUsdcBalance(n, rw.address).catch(() => 0n);
          if (theirs < RECIPIENT_GAS_UNITS) draft.tipUnits = RECIPIENT_GAS_UNITS;
        }
        const total = (units() ?? 0n) + feeOf(units() ?? 0n) + draft.tipUnits;
        const enough = draft.balance >= total + draft.gasUnits;
        wallet.replaceChildren(el('p', {}, el('strong', { text: short(address) }), ` · $${formatUsdc(draft.balance)} USDC on ${n.name}`));
        if (!enough) {
          wallet.append(el('p', { class: 'gc-error', text: `You need $${formatUsdc(total + draft.gasUnits - draft.balance)} more USDC on ${n.name}. You pay $${formatUsdc(total)} in total, plus a network fee of under a cent.` }));
          // Owner, 2026-12-24: not a dead end. Move USDC from another network, or add funds with a card, right here.
          if (usdcGas) {
            const { topUpBox } = await import('./topup.js');
            wallet.append(topUpBox({ net: n, arcAddress: address, need: total + draft.gasUnits - draft.balance, onArrived: () => void settleSoon(address) }));
          }
        }
        cont.disabled = !enough;
      } catch {
        wallet.replaceChildren(el('p', { class: 'gc-error', text: `Your USDC on ${n.name} could not be read. Try again.` }), btn('Try again', 'gc-btn gc-btn--line', () => void settle(address)));
      }
    };
    void (async () => {
      const w = await import('./wallet.js');
      if (n.family === 'solana') {
        const a = w.solanaAccount();
        if (!a) return void wallet.replaceChildren(el('p', { class: 'gc-muted', text: 'Connect a Solana wallet in Aretia (the wallet button at the top), then come back.' }));
        return settle(a);
      }
      const current = await w.evmAccount();
      if (current) return settle(current);
      wallet.replaceChildren(el('p', { class: 'gc-muted', text: `Your Aretia account has no ${n.name} wallet connected. Pick a Solana network, or connect an Ethereum-style wallet in Aretia.` }), btn('Connect in Aretia', 'gc-btn gc-btn--line', () => w.openConnect()));
    })();
  }

  function stepTheme(body: HTMLElement): void {
    const preview = el('div', { class: 'gc-preview' });
    const paint = (): void => preview.replaceChildren(giftCardVisual({ theme: draft.theme, amount: formatUsdc(units()!), message: draft.message, from: `@${session!.profile.username}`, to: `@${draft.recipient!.username}`, network: draft.network!.name }));
    const themes = el('div', { class: 'gc-themes' });
    for (const t of draft.tier ? [] : FREE_THEMES) {
      const b = btn('', 'gc-theme', () => {
        draft.theme = t;
        themes.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        paint();
      }, { 'aria-pressed': String(draft.theme === t) });
      b.append(el('span', { class: `gc-swatch gc-card--${t}` }, svg(THEME_MARK[t], 16)), el('small', { text: THEME_LABEL[t] }));
      themes.append(b);
    }
    const msg = el('textarea', { class: 'gc-input gc-text', attrs: { maxlength: String(MESSAGE_MAX), rows: '3', placeholder: 'Happy Birthday! Wishing you an amazing year ahead.', 'aria-label': 'Personal message' } });
    msg.value = draft.message;
    const count = el('small', { class: 'gc-count', text: `${draft.message.length}/${MESSAGE_MAX}` });
    msg.addEventListener('input', () => {
      draft.message = msg.value;
      count.textContent = `${msg.value.length}/${MESSAGE_MAX}`;
      paint();
    });
    paint();
    body.append(el('h3', { class: 'gc-h3', text: 'Make it theirs' }), preview, draft.tier ? el('p', { class: 'gc-hint', text: `The ${draft.tier.name} design stays with this card. Add a message below.` }) : themes, el('label', { class: 'gc-label', text: 'Personal message (optional, kept by Aretia, not on-chain)' }), msg, count, nextBtn('Continue', true, () => go({ kind: 'send', step: 5 })));
  }

  function stepExpiry(body: HTMLElement): void {
    const opts = el('div', { class: 'gc-chips', attrs: { role: 'radiogroup', 'aria-label': 'Expiry' } });
    for (const d of EXPIRY_DAYS) opts.append(btn(`${d} days`, 'gc-chip', () => {
      draft.expiryDays = d;
      go({ kind: 'send', step: 5 });
    }, { role: 'radio', 'aria-checked': String(draft.expiryDays === d) }));
    body.append(
      el('h3', { class: 'gc-h3', text: 'How long can they accept it?' }), opts,
      el('p', { class: 'gc-hint', text: `If it is not accepted by ${dateText(Date.now() + draft.expiryDays * 86_400_000)}, the gift expires and the USDC becomes refundable to you, by the smart contract's rules: anyone can trigger the refund, and it always goes back to your wallet.` }),
      el('p', { class: 'gc-hint', text: `@${draft.recipient!.username} is told in Aretia as soon as the gift is confirmed on-chain.` }),
      nextBtn('Review', true, () => go({ kind: 'send', step: 6 })),
    );
  }

  function stepReview(body: HTMLElement): void {
    const u = units()!;
    const n = draft.network!;
    const rw = draft.recipient!.wallets.find((w) => w.network === n.family)!;
    const line = (k: string, v: string): HTMLElement => el('div', { class: 'gc-kv' }, el('span', { text: k }), el('strong', { text: v }));
    const tick = el('input', { attrs: { type: 'checkbox', id: 'gc-understood' } });
    tick.checked = draft.understood;
    const confirm = nextBtn(`Confirm and send $${formatUsdc(u)}`, draft.understood, () => void sendGift());
    tick.addEventListener('change', () => {
      draft.understood = tick.checked;
      confirm.disabled = !tick.checked || busy;
    });
    body.append(
      el('h3', { class: 'gc-h3', text: 'Review your gift' }),
      giftCardVisual({ theme: draft.theme, amount: formatUsdc(u), message: draft.message, from: `@${session!.profile.username}`, to: `@${draft.recipient!.username}`, network: n.name }, 'sm'),
      el('div', { class: 'gc-kvs' },
        line('Recipient', `@${draft.recipient!.username}`), line('Recipient wallet', short(rw.address)), line('Gift amount', `$${formatUsdc(u)}`), line('Asset', 'USDC'), line('Network', n.name),
        line('Message', draft.message || '—'), line('Expires', `${dateText(Date.now() + draft.expiryDays * 86_400_000)} (${draft.expiryDays} days)`),
        ...(draft.tipUnits > 0n ? [line('So they can accept', `$${formatUsdc(draft.tipUnits)} USDC for their network fee`)] : []),
        line('You pay', `$${formatUsdc(u + feeOf(u) + draft.tipUnits)}`), line('Paying from', short(draft.senderAddress!)),
      ),
      el('p', { class: 'gc-note', text: 'Your USDC will be locked in the Aretia GiftCard smart contract once you confirm. The recipient gets the full gift amount. If it is declined, cancelled or expires, you get everything back.' }),
      ...(n.testnet ? [el('p', { class: 'gc-note', text: 'This is a test network: test USDC only.' })] : []),
      el('label', { class: 'gc-tick' }, tick, ' I understand my USDC is locked until the gift is accepted, cancelled or refunded.'),
      confirm,
    );
  }

  function setProgress(i: number, state: 'doing' | 'done' | 'failed', note = ''): void {
    progress[i]!.state = state;
    if (state === 'doing') for (let j = i + 1; j < progress.length; j++) progress[j]!.state = 'todo';
    progressNote = note;
    if (screen.kind === 'progress') draw();
  }

  /** Waits for the server to read the gift back from the chain (it checks at a confirmed depth). */
  async function untilSettled(giftId: string, from: GiftView['status'][], tx?: string, minutes = 6): Promise<GiftView> {
    const end = Date.now() + minutes * 60_000;
    let last: GiftView | null = null;
    while (Date.now() < end) {
      try {
        last = (await api.sync(giftId, tx)).gift;
        if (!from.includes(last.status)) return last;
      } catch {
        // the network or Aretia is busy: look again
      }
      await new Promise((r) => setTimeout(r, 6000));
    }
    if (last) return last;
    throw new Error('Still confirming. Your gift is safe on-chain; it will update here by itself.');
  }

  async function sendGift(): Promise<void> {
    if (busy) return;
    busy = true;
    const n = draft.network!;
    const u = units()!;
    const tip = n.family === 'evm' ? draft.tipUnits : 0n;
    progress.splice(0, progress.length, ...(n.family === 'evm' ? ['Preparing your gift', 'Approve exactly this amount of USDC', 'Lock the USDC in the GiftCard contract', 'Confirming on-chain', ...(tip > 0n ? [`Send $${formatUsdc(tip)} so @${draft.recipient!.username} can accept`] : [])] : ['Preparing your gift', 'Lock the USDC in the GiftCard program', 'Confirming on-chain']).map((label) => ({ label, state: 'todo' as const })));
    go({ kind: 'progress' });
    try {
      setProgress(0, 'doing');
      const d = await api.draft({ recipient: draft.recipient!.username!, network: n.key, amount: u.toString(), expiryDays: draft.expiryDays, theme: draft.theme, message: draft.message, senderAddress: draft.senderAddress!, recipientAddress: draft.recipient!.wallets.find((w) => w.network === n.family)!.address });
      const s: SignValues = d.sign;
      if (s.amountUnits !== u.toString() || s.contract !== n.contract || s.usdc !== n.usdc) throw new Error('The gift came back different from what you reviewed. Nothing was sent.');
      setProgress(0, 'done');
      const w = await import('./wallet.js');
      let gift: GiftView;
      if (n.family === 'evm') {
        setProgress(1, 'doing', 'Approve in your wallet. Only this gift total is approved.');
        if ((await w.evmAllowance(n, s.sender)) < u + feeOf(u)) {
          const approveHash = await w.evmSend(n, evmApprove(s.sender, n.usdc!, n.contract!, u + feeOf(u), n.chainId!));
          const a = await w.evmWait(n, approveHash);
          if (a !== 'confirmed') throw new Error(a === 'failed' ? 'The approval failed on-chain. Nothing was locked.' : 'The approval is taking long. Try again once it shows in your wallet.');
        }
        setProgress(1, 'done');
        setProgress(2, 'doing', 'Confirm the gift in your wallet.');
        const hash = await w.evmSend(n, evmCreate(s.sender, n.contract!, s.recipient, u, s.expiry, s.ref, n.chainId!));
        setProgress(2, 'done');
        setProgress(3, 'doing', 'Waiting for the network to confirm it. This can take a minute.');
        gift = (await api.funding(d.giftId, { tx: hash })).gift;
        if (gift.status === 'funding') gift = await untilSettled(d.giftId, ['funding']);
        if (tip > 0n && gift.status !== 'failed') {
          setProgress(3, 'done');
          setProgress(4, 'doing', `Confirm $${formatUsdc(tip)} USDC in your wallet: it lets @${draft.recipient!.username} pay the tiny network fee to accept.`);
          try {
            await w.evmSend(n, evmTransfer(s.sender, n.usdc!, s.recipient, tip, n.chainId!));
          } catch {
            // The gift itself is safe; the recipient can still accept once they hold a little USDC on this network.
          }
        }
      } else {
        setProgress(1, 'doing', 'Confirm the gift in your wallet.');
        const id = BigInt(s.chainGiftId!);
        const addrs = await w.solAddresses(n, s.sender, s.recipient, id);
        const sig = await w.solSend(n, s.sender, solCreateAccounts(s.sender, s.recipient, n.usdc!, addrs), await solCreateData(id, u, s.expiry, s.ref));
        setProgress(1, 'done');
        setProgress(2, 'doing', 'Waiting for Solana to finalise it. This takes about half a minute.');
        const outcome = await w.solWait(n, sig);
        if (outcome === 'failed') throw new Error('The transaction failed on Solana. Nothing was locked.');
        gift = (await api.funding(d.giftId, { address: addrs.gift, tx: sig })).gift;
        if (gift.status === 'funding') gift = await untilSettled(d.giftId, ['funding']);
      }
      if (gift.status === 'failed') throw new Error('The gift could not be confirmed as you set it up. Open it from Sent to see the transaction.');
      progress.forEach((p) => (p.state = 'done'));
      busy = false;
      if (draft.inviteCode) void api.inviteSent(draft.inviteCode, gift.id).catch(() => undefined);
      draft = freshDraft();
      go({ kind: 'sent', gift });
    } catch (e) {
      const i = progress.findIndex((p) => p.state === 'doing');
      if (i >= 0) setProgress(i, 'failed');
      busy = false;
      const raw = (e as Error)?.message ?? '';
      error = /reject|denied|cancel/i.test(raw) ? 'You declined in your wallet. Nothing was sent.' : raw || 'Something went wrong.';
      draw();
    }
  }

  function drawProgress(): void {
    shell.append(el('h2', { class: 'gc-h2', text: 'Sending your gift' }), el('ol', { class: 'gc-progress' }, ...progress.map((p) => el('li', { class: `gc-progress__${p.state}` }, el('span', { class: 'gc-progress__dot' }, p.state === 'done' ? svg(ICON.check, 14) : p.state === 'failed' ? svg(ICON.x, 14) : ''), el('span', { text: p.label })))));
    if (progressNote) shell.append(el('p', { class: 'gc-hint', text: progressNote }));
    if (!busy) shell.append(btn('Back to GiftCard', 'gc-btn gc-btn--line', () => go({ kind: 'home' })));
  }

  function drawSent(g: GiftView): void {
    shell.append(el('section', { class: 'gc-done' },
      giftCardVisual({ theme: g.theme, amount: g.amount, message: g.message, from: who(g.sender), to: who(g.recipient), network: g.networkName }),
      el('h2', { class: 'gc-h1', text: 'Your gift is on its way!' }),
      el('div', { class: 'gc-kvs' }, kv('Recipient', who(g.recipient)), kv('Amount', `$${g.amount} USDC`), kv('Network', g.networkName), kv('Transaction', g.createTx ? short(g.createTx) : '—')),
      g.createTxUrl ? linkBtn('View transaction', g.createTxUrl) : '',
      btn('Return to GiftCard', 'gc-btn gc-btn--solid', () => {
        tab = 'sent';
        go({ kind: 'home' });
        void loadHome();
      }),
    ));
  }
  const kv = (k: string, v: string): HTMLElement => el('div', { class: 'gc-kv' }, el('span', { text: k }), el('strong', { text: v }));
  const linkBtn = (text: string, href: string): HTMLAnchorElement => {
    const a = el('a', { class: 'gc-btn gc-btn--line', text, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
    a.append(svg(ICON.ext, 14));
    return a;
  };

  // ---- one gift ----------------------------------------------------------------------------------------------------------
  function drawGift(id: string): void {
    shell.append(el('div', { class: 'gc-bar' }, backBtn(() => go({ kind: 'home' })), el('h2', { class: 'gc-h2', text: 'Gift' })));
    const body = el('section', { class: 'gc-panel' }, el('div', { class: 'gc-card gc-skel gc-card--lg' }));
    shell.append(body);
    void api.get(id).then(({ gift, events }) => {
      paintGift(body, gift, events);
      if (gift.role === 'recipient' && !gift.seen) void api.seen(gift.id).catch(() => undefined);
      // A gift still moving is read back from the chain now, so the page is current.
      if (['funding', 'pending', 'declined', 'expired'].includes(gift.status)) void api.sync(gift.id).then((r) => (r.gift.status !== gift.status ? paintGift(body, r.gift, events) : undefined)).catch(() => undefined);
    }).catch((e) => body.replaceChildren(el('p', { class: 'gc-error', text: (e as Error).message })));
  }

  function paintGift(body: HTMLElement, g: GiftView, events: GiftEvent[]): void {
    const net = networks.find((n) => n.key === g.network);
    const actions = el('div', { class: 'gc-actions-row' });
    const act = (label: string, action: GiftAction, cls: string, ask?: string): void => {
      actions.append(btn(label, cls, () => {
        if (ask && !window.confirm(ask)) return;
        void runAction(g, action, body);
      }));
    };
    if (g.role === 'recipient' && g.status === 'pending') {
      act('Accept Gift', 'accept', 'gc-btn gc-btn--solid');
      act('Decline Gift', 'decline', 'gc-btn gc-btn--line', `Decline this $${g.amount} USDC gift from ${who(g.sender)}? The USDC goes back to them. This cannot be undone.`);
    }
    if (g.role === 'recipient' && g.status === 'expired') act('Decline Gift', 'decline', 'gc-btn gc-btn--line', 'Decline this expired gift? The USDC can then go back to the sender.');
    if (g.role === 'sender' && g.status === 'pending') act('Cancel gift', 'cancel', 'gc-btn gc-btn--line', `Cancel this gift and take $${g.amount} USDC back?`);
    if (g.role === 'sender' && (g.status === 'declined' || g.status === 'expired')) act(`Refund $${g.amount} USDC`, 'refund', 'gc-btn gc-btn--solid');
    const mine = g.role === 'recipient' ? g.recipient.address : g.sender.address;
    body.replaceChildren(
      giftCardVisual({ theme: g.theme, amount: g.amount, message: g.message, from: who(g.sender), to: who(g.recipient), network: g.networkName }),
      el('div', { class: 'gc-kvs' },
        kv('Status', STATUS_LABEL[g.status] ?? g.status), kv('From', `${who(g.sender)} · ${short(g.sender.address)}`), kv('To', `${who(g.recipient)} · ${short(g.recipient.address)}`),
        kv('Amount', `$${g.amount} USDC`), kv('Network', g.networkName), kv(g.role === 'recipient' ? 'Received' : 'Sent', dateText(g.fundedAt ?? g.createdAt)), kv('Expires', dateText(g.expiry)), kv('Reference', g.id.slice(0, 8).toUpperCase()),
      ),
      g.status === 'pending' && g.role === 'recipient' ? el('p', { class: 'gc-note', text: `Accepting sends $${g.amount} USDC straight to your wallet ${short(mine)} on ${g.networkName}. You approve it in your wallet; it needs a little ${net?.family === 'solana' ? 'SOL' : 'network coin'} for the fee.` }) : '',
      g.status === 'expired' && g.role === 'sender' ? el('p', { class: 'gc-note', text: 'This gift expired before it was accepted. The USDC is refundable to you.' }) : '',
      actions,
      el('h3', { class: 'gc-h3', text: 'History' }),
      el('ol', { class: 'gc-history' }, ...events.map((e) => el('li', {}, el('strong', { text: EVENT_LABEL[e.kind] ?? e.kind }), el('small', { text: timeText(e.at) }), e.tx && net ? el('a', { text: short(e.tx), attrs: { href: net.explorerTx + e.tx + (net.testnet && net.key === 'solana' ? '?cluster=devnet' : ''), target: '_blank', rel: 'noopener noreferrer' } }) : ''))),
    );
    if (error) body.prepend(el('p', { class: 'gc-error', text: error }));
  }

  async function runAction(g: GiftView, action: GiftAction, body: HTMLElement): Promise<void> {
    if (busy) return;
    const n = networks.find((x) => x.key === g.network);
    if (!n?.contract) return fail(new Error('This network is not available right now.'));
    busy = true;
    error = null;
    const status = el('p', { class: 'gc-hint', text: 'Approve in your wallet…' });
    body.prepend(status);
    try {
      const w = await import('./wallet.js');
      const me = g.role === 'recipient' ? g.recipient.address : g.sender.address;
      let tx: string;
      if (n.family === 'evm') {
        const acct = await w.evmAccount();
        if (!acct) throw new Error('Connect the Ethereum-style wallet this gift is for in Aretia first.');
        if (acct.toLowerCase() !== me.toLowerCase()) throw new Error(`Switch your wallet to ${short(me)}, the wallet this gift is for.`);
        tx = await w.evmSend(n, evmAction(action, acct, n.contract, BigInt(g.chainGiftId!), n.chainId!));
        status.textContent = 'Sent. Waiting for the network to confirm it…';
        const o = await w.evmWait(n, tx);
        if (o === 'failed') throw new Error('The transaction failed on-chain. Nothing changed.');
      } else {
        const acct = w.solanaAccount();
        if (acct !== me) throw new Error(`Connect the Solana wallet ${short(me)} in Aretia, the wallet this gift is for.`);
        const addrs = await w.solAddresses(n, g.sender.address, g.recipient.address, BigInt(g.chainGiftId!));
        if (addrs.gift !== g.chainAddress) throw new Error('This gift record does not match. Nothing was sent.');
        tx = await w.solSend(n, acct, solActionAccounts(action, acct, g.sender.address, n.usdc!, addrs), await solActionData(action));
        status.textContent = 'Sent. Waiting for Solana to finalise it…';
        const o = await w.solWait(n, tx);
        if (o === 'failed') throw new Error('The transaction failed on Solana. Nothing changed.');
      }
      status.textContent = 'Confirming with Aretia…';
      const after = await untilSettled(g.id, [g.status === 'expired' ? 'expired' : g.status], tx);
      busy = false;
      if (action === 'accept' && after.status === 'redeemed') {
        shell.replaceChildren(el('section', { class: 'gc-done' },
          giftCardVisual({ theme: after.theme, amount: after.amount, message: after.message, from: who(after.sender), to: who(after.recipient), network: after.networkName }),
          el('h2', { class: 'gc-h1', text: 'Gift received!' }),
          el('p', { class: 'gc-lead', text: `$${after.amount} USDC has been added to your wallet.` }),
          after.endTxUrl ? linkBtn('View transaction', after.endTxUrl) : '',
          btn('Back to GiftCard', 'gc-btn gc-btn--solid', () => go({ kind: 'home' })),
        ));
        window.dispatchEvent(new CustomEvent('aretia:wallet-refresh'));
        return;
      }
      const { events } = await api.get(g.id);
      paintGift(body, after, events);
    } catch (e) {
      busy = false;
      status.remove();
      const raw = (e as Error)?.message ?? '';
      error = /reject|denied|cancel/i.test(raw) ? 'You declined in your wallet. Nothing changed.' : raw;
      body.prepend(el('p', { class: 'gc-error', text: error }));
    }
  }

  // ---- invites (a gift for someone not on Aretia yet) -----------------------------------------------------------------------
  const inviteUsd = (i: InviteView): string => formatUsdc(i.amountUnits);
  const fromName = (i: InviteView): string => i.sender.displayName || (i.sender.username ? `@${i.sender.username}` : 'A friend');

  /** Shown above everything when this visitor opened an invite link: the card, who it is from, and the next step. */
  function inviteBanner(): HTMLElement {
    const box = el('section', { class: 'gc-invite-hero' });
    const v = pendingView;
    if (!v) {
      box.append(el('div', { class: 'gc-skel gc-invite-hero__skel' }));
      return box;
    }
    const text = el('div', { class: 'gc-invite-hero__text' },
      el('span', { class: 'gc-kicker', text: 'A GIFT FOR YOU' }),
      el('h2', { class: 'gc-h1', text: `${fromName(v)} sent you $${inviteUsd(v)} USDC` }),
      el('p', { class: 'gc-muted', text: v.status === 'open'
        ? !session ? 'Create your free Aretia wallet to claim it: sign in with your email or a wallet you already have. Your wallet is yours alone; Aretia never holds your keys.' : !session.profile.username ? 'Choose your username, and the gift is claimed for you.' : 'Claiming…'
        : v.status === 'expired' ? 'This invite has expired. Ask the sender for a new one.' : 'This invite was already claimed or withdrawn.' }),
    );
    box.append(giftCardVisual({ theme: v.theme as Theme, amount: inviteUsd(v), message: v.message, from: fromName(v), to: 'you', network: 'USDC' }), text);
    if (v.status !== 'open') box.append(btn('Dismiss', 'gc-btn gc-btn--line', () => { forgetInvite(); draw(); }));
    return box;
  }

  async function claimPending(): Promise<void> {
    const code = pendingInvite;
    if (!code || claiming) return;
    claiming = true;
    try {
      const { invite } = await api.inviteClaim(code);
      forgetInvite();
      go({ kind: 'claimed', invite });
    } catch (e) {
      forgetInvite();
      error = (e as Error).message;
      draw();
    } finally {
      claiming = false;
    }
  }

  function drawClaimed(i: InviteView): void {
    shell.append(el('section', { class: 'gc-done' },
      giftCardVisual({ theme: i.theme as Theme, amount: inviteUsd(i), message: i.message, from: fromName(i), to: `@${session!.profile.username}`, network: 'USDC' }),
      el('h2', { class: 'gc-h1', text: 'Claimed. Welcome to Aretia!' }),
      el('p', { class: 'gc-muted', text: `${fromName(i)} has been told you joined. As soon as they send it, the gift appears under Received, and you accept it into your own wallet.` }),
      btn('Go to GiftCard', 'gc-btn gc-btn--solid', () => go({ kind: 'home' })),
    ));
  }

  /** The sender picks an amount, a design and a message for a friend who is not on Aretia yet. */
  function drawInvite(): void {
    shell.append(el('div', { class: 'gc-bar' }, backBtn(() => go({ kind: 'send', step: 1 })), el('h2', { class: 'gc-h2', text: 'Invite a friend with a gift' })));
    const body = el('section', { class: 'gc-panel' });
    shell.append(body);
    let tier: Tier | null = draft.tier;
    let amountText = tier ? String(tier.usd) : draft.amountText;
    let theme: Theme = draft.theme;
    let message = draft.message;
    const preview = el('div', { class: 'gc-preview' });
    const note = el('p', { class: 'gc-hint' });
    const create = nextBtn('Create invite link', false, () => void make());
    const paint = (): void => {
      const u = parseUsdc(amountText);
      const ok = u !== null && u >= MIN_UNITS && u <= maxUnits() && (!tier || BigInt(tier.usd) * 1_000_000n === u);
      preview.replaceChildren(giftCardVisual({ theme, amount: u ? formatUsdc(u) : '0.00', message, from: `@${session!.profile.username}`, to: 'a friend', network: 'USDC' }));
      note.textContent = ok ? `No money moves now. You send $${formatUsdc(u!)} USDC once they join.` : `Between $${formatUsdc(MIN_UNITS)} and $${maxUsd()} USDC.`;
      create.disabled = !ok || busy;
    };
    const chips = el('div', { class: 'gc-chips' });
    for (const t of TIERS.filter((x) => BigInt(x.usd) * 1_000_000n <= maxUnits())) {
      chips.append(btn(`${t.name} · $${t.usd.toLocaleString('en-US')}`, 'gc-chip', () => {
        tier = t;
        theme = t.theme;
        amountText = String(t.usd);
        amount.value = amountText;
        paint();
      }));
    }
    const amount = el('input', { class: 'gc-input', attrs: { inputmode: 'decimal', placeholder: 'Or your own amount, in USDC', 'aria-label': 'Amount in USDC' } });
    amount.value = amountText;
    amount.addEventListener('input', () => {
      amountText = amount.value;
      if (tier) {
        tier = null;
        theme = 'classic';
      }
      paint();
    });
    const msg = el('textarea', { class: 'gc-input', attrs: { maxlength: String(MESSAGE_MAX), rows: '2', placeholder: 'A note (optional)', 'aria-label': 'Message' } });
    msg.value = message;
    msg.addEventListener('input', () => {
      message = msg.value;
      paint();
    });
    async function make(): Promise<void> {
      const u = parseUsdc(amountText);
      if (!u) return;
      busy = true;
      paint();
      try {
        const { invite } = await api.inviteCreate({ amountUnits: u.toString(), theme, message });
        busy = false;
        go({ kind: 'invited', invite });
      } catch (e) {
        fail(e);
      }
    }
    body.append(preview, el('h3', { class: 'gc-h3', text: 'Amount' }), chips, amount, el('h3', { class: 'gc-h3', text: 'Message' }), msg, note, create);
    paint();
  }

  const shareInvite = (i: InviteView): HTMLElement => {
    const link = inviteLink(i.code);
    const field = el('input', { class: 'gc-input gc-invite-link', attrs: { readonly: '', 'aria-label': 'Invite link' } });
    field.value = link;
    const copy = btn('Copy link', 'gc-btn gc-btn--solid', () => {
      void navigator.clipboard?.writeText(link).then(() => (copy.textContent = 'Copied'));
    });
    const text = `I sent you a $${inviteUsd(i)} USDC gift on Aretia. Create your free wallet and claim it: ${link}`;
    const row = el('div', { class: 'gc-invite-acts' }, copy);
    if (typeof navigator.share === 'function') row.append(btn('Share', 'gc-btn gc-btn--line', () => void navigator.share({ title: 'A gift for you on Aretia', text, url: link }).catch(() => undefined)));
    row.append(
      linkA('WhatsApp', `https://wa.me/?text=${encodeURIComponent(text)}`),
      linkA('X', `https://x.com/intent/post?text=${encodeURIComponent(text)}`),
      linkA('Email', `mailto:?subject=${encodeURIComponent('A gift for you on Aretia')}&body=${encodeURIComponent(text)}`),
    );
    return el('div', { class: 'gc-invite-share' }, field, row);
  };
  const linkA = (label: string, href: string): HTMLAnchorElement => {
    const a = el('a', { class: 'gc-btn gc-btn--line', text: label, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } }) as HTMLAnchorElement;
    return a;
  };

  function drawInvited(i: InviteView): void {
    shell.append(el('section', { class: 'gc-done' },
      giftCardVisual({ theme: i.theme as Theme, amount: inviteUsd(i), message: i.message, from: `@${session!.profile.username}`, to: 'a friend', network: 'USDC' }),
      el('h2', { class: 'gc-h1', text: 'Your invite is ready' }),
      el('p', { class: 'gc-muted', text: `Send this link to your friend. When they join and claim it, you will see them under Invites, and send the $${inviteUsd(i)} gift in one step. The link lasts 30 days. Nothing has left your wallet.` }),
      shareInvite(i),
      btn('Back to GiftCard', 'gc-btn gc-btn--line', () => go({ kind: 'home' })),
    ));
  }

  /** The sender's invites on the home screen; a friend who joined gets a "Send gift" button that fills in the usual steps. */
  function invitesBox(): HTMLElement {
    const box = el('section', { class: 'gc-invites' });
    const live = (invites ?? []).filter((i) => i.status === 'open' || i.status === 'claimed');
    const head = el('div', { class: 'gc-invites__head' }, el('h2', { class: 'gc-h2 gc-section-title', text: 'Invites' }), btn('Invite a friend', 'gc-btn gc-btn--line', () => go({ kind: 'invite' })));
    box.append(head);
    if (invites === null) return box;
    if (live.length === 0) {
      box.append(el('p', { class: 'gc-muted', text: 'Gift someone who is not on Aretia yet: they get a link, create a free wallet and claim it, and you send the gift.' }));
      return box;
    }
    const list = el('div', { class: 'gc-list' });
    for (const i of live) {
      const row = el('div', { class: `gc-row gc-invite-row${i.status === 'claimed' ? ' is-joined' : ''}` });
      const main = el('span', { class: 'gc-row__main' },
        el('strong', { text: i.status === 'claimed' ? `@${i.claimedBy?.username ?? 'friend'} joined` : `$${inviteUsd(i)} invite, waiting` }),
        el('small', { text: i.status === 'claimed' ? `Send the $${inviteUsd(i)} gift you promised.` : `Link made ${timeText(i.createdAt)} · lasts until ${timeText(i.expiresAt)}` }));
      row.append(el('span', { class: 'gc-avatar', text: i.status === 'claimed' ? (i.claimedBy?.username ?? '?').slice(0, 2).toUpperCase() : '✉' }), main);
      if (i.status === 'claimed') row.append(btn('Send gift', 'gc-btn gc-btn--solid', () => void sendFor(i)));
      else row.append(btn('Copy link', 'gc-btn gc-btn--line', () => void navigator.clipboard?.writeText(inviteLink(i.code))), btn('Withdraw', 'gc-btn gc-btn--ghost', () => void api.inviteCancel(i.code).then(() => loadHome()).catch(fail)));
      list.append(row);
    }
    box.append(list);
    return box;
  }

  /** Fills in the usual send steps from a claimed invite: the friend, the amount and the design. */
  async function sendFor(i: InviteView): Promise<void> {
    try {
      const found = (await profiles.lookup(session!, `@${i.claimedBy?.username ?? ''}`)).find((p) => p.username === i.claimedBy?.username);
      if (!found) throw new Error('Your friend could not be found. Try again in a moment.');
      draft = freshDraft();
      draft.recipient = found;
      draft.inviteCode = i.code;
      draft.tier = tierOf(i.theme) ?? null;
      draft.theme = i.theme as Theme;
      draft.amountText = formatUsdc(i.amountUnits).replace(/,/g, '');
      draft.message = i.message;
      go({ kind: 'send', step: draft.tier ? 3 : 2 });
    } catch (e) {
      fail(e);
    }
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------------
  function draw(): void {
    shell.replaceChildren();
    shell.dataset.screen = !session ? 'welcome' : !session.profile.username ? 'username' : screen.kind;
    if (error && screen.kind !== 'gift') shell.append(el('p', { class: 'gc-error', attrs: { role: 'alert' }, text: error }));
    if (pendingInvite && screen.kind !== 'claimed') shell.append(inviteBanner());
    if (!session) return drawSignedOut();
    if (!session.profile.username) return drawUsername();
    if (pendingInvite && !claiming) void claimPending();
    if (screen.kind === 'home') drawHome();
    else if (screen.kind === 'invite') drawInvite();
    else if (screen.kind === 'invited') drawInvited(screen.invite);
    else if (screen.kind === 'claimed') drawClaimed(screen.invite);
    else if (screen.kind === 'send') drawSend(screen.step);
    else if (screen.kind === 'progress') drawProgress();
    else if (screen.kind === 'sent') drawSent(screen.gift);
    else if (screen.kind === 'gift') drawGift(screen.id);
    else if (screen.kind === 'notices') drawNotices();
  }

  let started = false;
  return {
    onShow(hash: string) {
      const id = /^#\/giftcard\/([0-9a-f-]{36})/.exec(hash)?.[1];
      if (!started) {
        started = true;
        void api.networks().then((n) => { networks = n; if (screen.kind === 'home') draw(); }).catch(() => undefined);
      }
      session = profiles.saved();
      if (!session) autoTried = false; // each visit uses the signed-in wallet again, without a button
      if (!profileWatch) {
        profileWatch = true;
        // The app signs in to Aretia in the background (profile/onboard.ts): GiftCard opens as soon as that session exists.
        window.addEventListener(PROFILE_EVENT, () => {
          const s = profiles.saved();
          if (s && !session) {
            session = s;
            void loadHome();
            draw();
          }
        });
      }
      const code = /^#\/giftcard\/invite\/([a-z0-9]{10})/.exec(hash)?.[1];
      if (code) {
        pendingInvite = code;
        try {
          localStorage.setItem(INVITE_KEY, code);
        } catch {
          // kept for this visit only
        }
        history.replaceState(null, '', '#/giftcard');
      }
      if (pendingInvite && !pendingView) void api.invitePeek(pendingInvite).then((r) => { pendingView = r.invite; draw(); }).catch((e) => { error = (e as Error).message; forgetInvite(); draw(); });
      if (id) go({ kind: 'gift', id });
      else if (screen.kind !== 'send' && screen.kind !== 'progress') {
        screen = { kind: 'home' };
        draw();
        void loadHome();
      }
    },
  };
}
