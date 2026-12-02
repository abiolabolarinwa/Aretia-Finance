/**
 * Phones: the person's avatar at the top left of the site bar (in place of the logo) opens a sidebar from the left with everything the
 * app does, each with a plain title and a line saying what it is for. The avatar is drawn from the connected wallet's address (the same
 * colours for the same wallet, nothing sent anywhere); with no wallet it is a plain person. Every row presses the control the page
 * already has, so each place opens exactly as it does from the bottom bar or the logo's sheet.
 */
import { openPromote } from './walletPromote';
import { openSettings } from './walletSettings';
import { moodFace } from './walletBalanceMood';
import { isNativeApp } from '../lib/nativeApp';
import { perpsListed } from './walletPerpsFlag';

interface Item {
  title: string;
  sub: string;
  icon: string;
  go: () => void;
  /** The wallet page this opens, to mark the one you are on. */
  view?: string;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function svg(paths: string, size = 20): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  for (const d of paths.split('|')) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

/** Two hues from a wallet address, so the same wallet always gets the same avatar. Pure. */
export function avatarHues(address: string): [number, number] {
  let h = 2166136261;
  for (const ch of address) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return [h % 360, (h >>> 9) % 360];
}

const ICONS = {
  home: 'M3.5 10.5L12 3.5l8.5 7|M5.5 9v10.5a1 1 0 0 0 1 1H10v-6h4v6h3.5a1 1 0 0 0 1-1V9',
  markets: 'M7 4L3 8l4 4M3 8h14|M17 20l4-4-4-4M21 16H7',
  favourites: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z',
  launchbox: 'M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z|M3.5 7.5L12 12l8.5-4.5|M12 12v9',
  pay: 'M7 17L17 7M9 7h8v8',
  launch: 'M12 3c3 2 4.5 5 4.5 9l-2 3h-5l-2-3C7.5 8 9 5 12 3z|M9.5 15l-2 4 3-1.5M14.5 15l2 4-3-1.5|M12 9.5h.01',
  promote: 'M3.5 10.5v3a1 1 0 0 0 1 1H7l6 4.5v-14L7 9.5H4.5a1 1 0 0 0-1 1z|M16.5 9a4 4 0 0 1 0 6|M19 6.5a7.5 7.5 0 0 1 0 11',
  shield: 'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6z',
  radar: 'M12 12m-8.5 0a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0|M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0|M12 12l6-6',
  activity: 'M4 6h16M4 12h16M4 18h10',
  referrals: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z|M2.5 20a6.5 6.5 0 0 1 13 0|M16 4.5a3.5 3.5 0 0 1 0 6.5|M18 14a6.5 6.5 0 0 1 3.5 6',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z|M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M4.5 20a7.5 7.5 0 0 1 15 0',
  perps: 'M4 17l5-5 4 4 7-8|M15 8h5v5',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z|M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
} as const;

export const PROMOTE_ICON = ICONS.promote;

const nav = (view: string) => (): void => document.querySelector<HTMLElement>(`.wapp__nav [data-nav="${view}"]`)?.click();

/** Pages the phone app leaves out for now (the website keeps them). */
export const APP_HIDDEN_VIEWS = ['radar', 'shield'];

/** Everything the app does, grouped, with plain titles and what each is for. In the app, Radar and Shield are left out for now. */
export function sidebarGroups(inApp = isNativeApp()): [string, Item[]][] {
  const groups: [string, Item[]][] = [
    ['Money', [
      { title: 'Home', sub: 'Your balance and the tokens you hold', icon: ICONS.home, go: nav('dashboard'), view: 'dashboard' },
      { title: 'Pay', sub: 'Send, receive, cash out or top up', icon: ICONS.pay, go: nav('send'), view: 'send' },
    ]],
    ['Trade', [
      { title: 'Markets', sub: 'Find tokens on every network and trade them', icon: ICONS.markets, go: nav('swings'), view: 'swings' },
      // Perpetual Market (Hyperliquid) sits under Markets on the web; in the app it is reached from the Tokens · Perps · Stocks switch on
      // Markets, or listed here too once switched on in Settings > Labs.
      ...(!inApp || perpsListed() ? [{ title: 'Your perps', sub: 'Positions, open orders and trades on Hyperliquid', icon: ICONS.perps, go: () => (location.hash = '#/perps/account'), view: 'perps' }] : []),
      { title: 'Favourites', sub: 'Tokens you starred, with price alerts', icon: ICONS.favourites, go: nav('favourites'), view: 'favourites' },
      { title: 'Launch Box', sub: 'Every token launched with Aretia', icon: ICONS.launchbox, go: nav('launchbox'), view: 'launchbox' },
    ]],
    ['Create', [
      { title: 'Launch a token', sub: 'Make your own token and give it a market', icon: ICONS.launch, go: nav('launch'), view: 'launch' },
      { title: 'Promote your token', sub: 'Ask for a featured spot on Aretia', icon: ICONS.promote, go: () => openPromote('featured') },
    ]],
    ['Safety and history', [
      { title: 'Shield', sub: 'Check a token or an address before you trust it', icon: ICONS.shield, go: nav('shield'), view: 'shield' },
      { title: 'Radar', sub: 'Look up any token: market, contract and holders', icon: ICONS.radar, go: nav('radar'), view: 'radar' },
      { title: 'Activity', sub: 'What this wallet has sent and received', icon: ICONS.activity, go: nav('activity'), view: 'activity' },
      { title: 'Referrals', sub: 'Invite people and see what you have earned', icon: ICONS.referrals, go: nav('referrals'), view: 'referrals' },
    ]],
    ['App', [
      { title: 'Settings', sub: 'Appearance, sound, alerts and this device', icon: ICONS.settings, go: () => openSettings() },
    ]],
  ];
  if (!inApp) return groups;
  // Without Shield and Radar, what is left of "Safety and history" is history.
  return groups.map(([t, items]): [string, Item[]] => [t === 'Safety and history' ? 'History' : t, items.filter((i) => !(i.view && APP_HIDDEN_VIEWS.includes(i.view)))]).filter(([, items]) => items.length > 0);
}

function avatar(address: string | null, cls: string): HTMLElement {
  // A smiling face: on the wallet's own colours once one is connected (the same wallet always gets the same colours), on a plain
  // circle before that.
  const a = el('span', `${cls} is-emoji`);
  a.setAttribute('aria-hidden', 'true');
  if (address) {
    const [h1, h2] = avatarHues(address);
    a.style.background = `linear-gradient(135deg, hsl(${h1} 75% 55%), hsl(${h2} 70% 45%))`;
    a.classList.add('is-wallet');
  }
  // The face follows the wallet's value: a grin when it has risen, a frown when it has fallen (walletBalanceMood.ts).
  a.append(el('span', 'wsb-emoji', moodFace()));
  return a;
}

export function initSidebar(): void {
  if (!window.matchMedia('(max-width: 720px)').matches) return;
  const bar = document.querySelector<HTMLElement>('header.nav .nav__bar');
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  if (!bar || !root || bar.querySelector('.wsb-avatar')) return;
  const address = (): string | null => {
    const t = document.querySelector('[data-address]')?.textContent?.trim();
    return root.dataset.connected === 'true' && t ? t : null;
  };

  const btn = el('button', 'wsb-avatar');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Open the menu');
  btn.setAttribute('aria-expanded', 'false');
  bar.prepend(btn);
  const paintAvatar = (): void => btn.replaceChildren(avatar(address(), 'wsb-face'));

  const scrim = el('div', 'wsb-scrim');
  scrim.hidden = true;
  const panel = el('aside', 'wsb');
  panel.setAttribute('aria-label', 'Menu');
  panel.hidden = true;
  document.body.append(scrim, panel);

  const close = (): void => {
    panel.classList.remove('is-open');
    scrim.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    window.setTimeout(() => {
      if (!panel.classList.contains('is-open')) {
        panel.hidden = true;
        scrim.hidden = true;
      }
    }, 240);
  };

  const draw = (): void => {
    panel.replaceChildren();
    const head = el('div', 'wsb__head');
    const a = address();
    head.append(avatar(a, 'wsb-face wsb-face--big'));
    const who = el('div', 'wsb__who');
    if (a) {
      // The balance is the one the page already shows (Home's total); the address copies with the icon beside it.
      const total = document.querySelector('[data-total]')?.textContent?.trim() ?? '';
      const addr = el('span', 'wsb__addr');
      const copy = el('button', 'wsb__copy');
      copy.type = 'button';
      copy.setAttribute('aria-label', 'Copy your wallet address');
      copy.append(svg(ICONS.copy, 15));
      copy.addEventListener('click', () => {
        void Promise.resolve(navigator.clipboard?.writeText(a)).then(
          () => {
            copy.replaceChildren(svg(ICONS.check, 15));
            copy.classList.add('is-done');
            copy.setAttribute('aria-label', 'Copied');
          },
          () => undefined,
        );
      });
      addr.append(el('small', '', `${a.slice(0, 4)}…${a.slice(-4)}`), copy);
      who.append(el('strong', 'wsb__bal', total && total !== '—' ? total : 'Your wallet'), addr);
      head.append(who);
    } else {
      who.append(el('strong', '', 'Not connected'), el('small', '', 'Connect to trade, pay and launch'));
      const act = el('button', 'wsb__act', 'Connect');
      act.type = 'button';
      act.addEventListener('click', () => {
        close();
        document.querySelector<HTMLElement>('[data-connect]')?.click();
      });
      head.append(who, act);
    }
    panel.append(head);
    const view = root.dataset.view;
    for (const [title, items] of sidebarGroups()) {
      const sec = el('section', 'wsb__sec');
      sec.append(el('h3', 'wsb__title', title));
      for (const it of items) {
        const b = el('button', 'wsb__item');
        b.type = 'button';
        if (it.view && it.view === view) b.setAttribute('aria-current', 'page');
        // Compact: the title only; what it is for is kept as the button's hint.
        b.title = it.sub;
        const text = el('span', 'wsb__text');
        text.append(el('strong', '', it.title));
        b.append(el('span', 'wsb__icon'), text);
        b.firstElementChild!.append(svg(it.icon, 18));
        b.addEventListener('click', () => {
          close();
          window.setTimeout(it.go, 60);
        });
        sec.append(b);
      }
      panel.append(sec);
    }
    panel.append(el('p', 'wsb__foot', 'Aretia never holds your keys.'));
  };

  btn.addEventListener('click', () => {
    draw();
    panel.hidden = false;
    scrim.hidden = false;
    requestAnimationFrame(() => {
      panel.classList.add('is-open');
      scrim.classList.add('is-open');
    });
    btn.setAttribute('aria-expanded', 'true');
  });
  scrim.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('is-open')) close();
  });
  window.addEventListener('hashchange', close);
  new MutationObserver(paintAvatar).observe(root, { attributes: true, attributeFilter: ['data-connected'] });
  const addr = document.querySelector('[data-address]');
  if (addr) new MutationObserver(paintAvatar).observe(addr, { childList: true, characterData: true, subtree: true });
  paintAvatar();
}
