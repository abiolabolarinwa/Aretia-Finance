/**
 * Phones: Settings, opened from the Settings tile in the logo's sheet. One place for what a person sets for themselves:
 * appearance, hiding amounts, notifications and price alerts, locking the wallet, the connected wallet, what this phone keeps
 * (recently viewed tokens, saved recipients) and help. Every row uses the control the page already has (the theme switch, the eye
 * button, the bell, the lock, the wallet button), so each setting behaves exactly as it does elsewhere.
 */
import { receiveSources } from './walletReceive';
import { clearRecent, loadRecent } from './walletRecentTokens';
import { CURRENCIES, currency, setCurrency } from './walletCurrency';
import { BOOK_KEY } from './walletAddressBook';
import { openInsight, closeInsight } from './walletInsights';
import { notifySound } from './walletNotifications';
import { LIQ_POP_KEY, TREND_POP_KEY, popOn, setPopOn } from './walletPopups';
import { PERPS_LAB_KEY, PERPS_TESTNET_KEY } from './walletPerpsFlag';
import { openAlerts } from './walletAlerts';
import { isNativeApp } from '../lib/nativeApp';
import { currentUsername as savedUsername } from '../profile/onboard';


import type { SoundStyle } from './walletSound';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const press = (sel: string): void => document.querySelector<HTMLElement>(sel)?.click();

function savedCount(): number {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(BOOK_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.length : 0;
  } catch {
    return 0;
  }
}

/** "Solana address" and "Ethereum-style address" rows for the connected wallets, each with a Copy button. */
function addressRows(): HTMLElement[] {
  const src = receiveSources();
  const out: HTMLElement[] = [];
  const add = (name: string, address: string | null | undefined): void => {
    if (!address) return;
    const copy = el('button', 'wst__link', 'Copy');
    copy.type = 'button';
    copy.setAttribute('aria-label', `Copy your ${name}`);
    copy.addEventListener('click', (e) => {
      e.stopPropagation();
      void navigator.clipboard?.writeText(address).then(() => {
        copy.textContent = 'Copied';
        window.setTimeout(() => (copy.textContent = 'Copy'), 1200);
      });
    });
    const r = row(name, `${address.slice(0, 6)}…${address.slice(-6)}`, copy);
    r.title = address;
    out.push(r);
  };
  add('Solana address', src?.solana());
  add('Ethereum-style address', src?.evm());
  return out;
}

function section(title: string, rows: HTMLElement[]): HTMLElement {
  const s = el('section', 'wst__sec');
  s.append(el('h3', 'wst__title', title));
  const list = el('div', 'wst__list');
  list.append(...rows);
  s.append(list);
  return s;
}

/** A row: a name, a line under it, and either a control on the right or a chevron when the whole row is a button. */
function row(name: string, sub: string, right: HTMLElement | null, onPress?: () => void): HTMLElement {
  const r = el(onPress ? 'button' : 'div', 'wst__row');
  if (r instanceof HTMLButtonElement) {
    r.type = 'button';
    r.addEventListener('click', onPress!);
  }
  const text = el('span', 'wst__text');
  text.append(el('strong', '', name));
  if (sub) text.append(el('small', '', sub));
  r.append(text, right ?? el('span', 'wst__chev', '›'));
  return r;
}

function toggle(on: boolean, label: string, flip: () => void): HTMLButtonElement {
  const b = el('button', 'wst__switch');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', String(on));
  b.setAttribute('aria-label', label);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    flip();
    b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true'));
  });
  return b;
}

interface EmailLogin {
  signedIn(): boolean;
  signOut(): void;
  exportKeys(): void;
}
const emailLogin = (): EmailLogin | undefined => (window as unknown as { AretiaEmailLogin?: EmailLogin }).AretiaEmailLogin;

/** Signs out whatever is connected, then shows the sign-in screen. */
function signOutAll(): void {
  const email = emailLogin();
  if (email?.signedIn()) return email.signOut(); // ends the session, disconnects both wallets and reloads
  void (window as unknown as { AretiaWallet?: { disconnect(): Promise<unknown> } }).AretiaWallet?.disconnect();
  window.dispatchEvent(new Event('aretia:disconnect-evm'));
  location.hash = '#/dashboard';
}

/** Builds the page fresh each time it opens, so every value is the current one. */
export function settingsPage(): HTMLElement {
  const page = el('div', 'wst');
  const go = (hash: string): void => {
    closeInsight();
    location.hash = hash;
  };
  const then = (fn: () => void) => (): void => {
    closeInsight();
    window.setTimeout(fn, 60);
  };

  // Appearance
  const dark = document.documentElement.dataset.theme === 'dark';
  const seg = el('div', 'wst__seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Appearance');
  for (const [mode, label] of [['light', 'Light'], ['dark', 'Dark']] as const) {
    const b = el('button', '', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String((mode === 'dark') === dark));
    b.addEventListener('click', () => {
      const isDark = document.documentElement.dataset.theme === 'dark';
      if ((mode === 'dark') !== isDark) press('header.nav [data-theme-toggle]');
      seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
    seg.append(b);
  }
  const hideBtn = document.querySelector<HTMLElement>('[data-hide]');
  page.append(
    section('Appearance', [
      row('Theme', 'Light or dark, on this device', seg),
      row('Currency', 'Your balance is shown in this currency. Prices stay in US dollars.', (() => {
        const pick = document.createElement('select');
        pick.className = 'wst__select';
        pick.setAttribute('aria-label', 'Currency');
        for (const [code, name] of CURRENCIES) {
          const o = document.createElement('option');
          o.value = code;
          o.textContent = `${code} · ${name}`;
          o.selected = code === currency();
          pick.append(o);
        }
        pick.addEventListener('change', () => setCurrency(pick.value));
        return pick;
      })()),
      row('Hide amounts', 'Show •••• instead of balances and values', toggle(hideBtn?.getAttribute('aria-pressed') === 'true', 'Hide amounts', () => hideBtn?.click())),
    ]),
  );

  // Notifications
  const browserOn = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  // The notification sound: Chime, Bell, Soft or Off. Picking one plays it, so the choice is made by ear.
  const sound = el('div', 'wst__seg wst__seg--wide');
  sound.setAttribute('role', 'group');
  sound.setAttribute('aria-label', 'Notification sound');
  const current = (): string => (notifySound.on() ? notifySound.style() : 'off');
  for (const [key, label] of [['chime', 'Chime'], ['bell', 'Bell'], ['soft', 'Soft'], ['off', 'Off']] as const) {
    const b = el('button', '', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(current() === key));
    b.addEventListener('click', () => {
      if (key === 'off') notifySound.setOn(false);
      else {
        notifySound.setOn(true);
        notifySound.setStyle(key as SoundStyle);
        void notifySound.play(key as SoundStyle, 'up');
      }
      sound.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
    sound.append(b);
  }
  const soundRow = el('div', 'wst__row wst__row--stack');
  const soundText = el('span', 'wst__text');
  soundText.append(el('strong', '', 'Sound'), el('small', '', 'Rises for a price rise, falls for a drop. Tap one to hear it.'));
  soundRow.append(soundText, sound);
  page.append(
    section('Notifications', [
      soundRow,
      row('Notifications', 'What Aretia told you recently', null, then(() => press('[data-bell]'))),
      row('Alerts on your phone', 'Pop-up notifications for your watchlist and the tokens you bought', null, () => {
        closeInsight();
        // The card opens in its own sheet; before Markets has started it is on the Favourites page.
        window.setTimeout(() => {
          if (!openAlerts()) go('#/favourites');
        }, 80);
      }),
      ...(isNativeApp() ? [] : [row('This browser', browserOn === 'granted' ? 'Allowed to show notifications' : browserOn === 'denied' ? 'Blocked: allow Aretia in the phone settings' : browserOn === 'default' ? 'Not asked yet' : 'Not available here', el('span', `wst__dot is-${browserOn}`))]),
    ]),
  );

  // Wallet and security
  const connected = document.querySelector('header.nav .aw-connect-btn')?.getAttribute('data-connected') === 'true';
  page.append(
    section('Wallet and security', [
      // Aretia username (src/profile/onboard.ts): the name people pay with instead of an address.
      row('Username', savedUsername() ? `@${savedUsername()}` : 'Choose your @username so friends can pay you', null, then(() => void import('../profile/onboard').then((m) => m.askUsername()))),
      row(connected ? 'Connected wallet' : 'Connect a wallet', connected ? 'Switch or disconnect' : 'Phantom, Solflare and others', null, then(() => press('header.nav .aw-connect-btn'))),
      row('Lock wallet', 'Protect this wallet on this device', null, then(() => press('[data-lock]'))),
      // The wallet's addresses (moved here from the sidebar card, owner 2026-12-11), each copied with a tap.
      ...addressRows(),
      // Signed in with email or Google (walletEmail.ts): the keys can be exported, and signing out ends the session on this device.
      ...(emailLogin()?.signedIn()
        ? [
            row('Export wallet keys', 'See your private keys, to use your wallets in another app', null, then(() => emailLogin()?.exportKeys())),
          ]
        : []),
      row('Transactions', 'Every trade, perps order and transfer', null, () => go('#/activity')),
      row('Your pools and fees', 'Pools you made and fees to collect', null, then(() => press('[data-open-pools]'))),
      // Invite friends lives in More (owner 2026-12-16).
    ]),
  );

  // Sign out: for everyone who is connected. Email and Google sign-ins end their session; wallets (Phantom, MetaMask...) disconnect.
  const signedIn = document.querySelector<HTMLElement>('[data-wapp]')?.dataset.connected === 'true' || !!emailLogin()?.signedIn();
  if (signedIn) {
    const out = row('Sign out', emailLogin()?.signedIn() ? 'Sign out of your email or Google wallet on this device' : 'Disconnect your wallets from Aretia on this device', null, then(() => signOutAll()));
    out.classList.add('wst__row--danger');
    page.append(section('Account', [out]));
  }

  // On this device
  const recent = loadRecent().length;
  const people = savedCount();
  const clearBtn = el('button', 'wst__link', recent > 0 ? 'Clear' : 'None');
  clearBtn.type = 'button';
  clearBtn.disabled = recent === 0;
  clearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    clearRecent();
    clearBtn.textContent = 'Cleared';
    clearBtn.disabled = true;
  });
  page.append(
    section('On this device', [
      row('Recently viewed tokens', recent === 1 ? '1 token' : `${recent} tokens`, clearBtn),
      row('Saved recipients', people === 1 ? '1 recipient, used in Pay' : `${people} recipients, used in Pay`, null, () => go('#/send')),
    ]),
  );

  // Help
  const link = (name: string, sub: string, href: string): HTMLElement => {
    const a = el('a', 'wst__row');
    a.href = href;
    const text = el('span', 'wst__text');
    text.append(el('strong', '', name), el('small', '', sub));
    a.append(text, el('span', 'wst__chev', '›'));
    return a;
  };
  // Labs: features still in preview, off until switched on here. Kept on this device.
  const labOn = (key: string): boolean => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  };
  const flipLab = (key: string): void => {
    try {
      localStorage.setItem(key, localStorage.getItem(key) === '1' ? '0' : '1');
    } catch {
      // storage blocked: the switch cannot be kept
    }
  };
  page.append(
    section('Pop-ups', [
      row('Liquidation warnings', isNativeApp() ? 'An alarm at 1% and 0.5% from liquidation while Aretia is open, and a notification at 3% and 1% while it is closed.' : 'A loud alarm and pop-up when a perps position is 1% and 0.5% from liquidation.', toggle(popOn(LIQ_POP_KEY), 'Liquidation warnings', () => setPopOn(LIQ_POP_KEY, !popOn(LIQ_POP_KEY)))),
      row('Trending tokens', 'Now and then, a token rising sharply. At most one every few minutes.', toggle(popOn(TREND_POP_KEY), 'Trending tokens', () => setPopOn(TREND_POP_KEY, !popOn(TREND_POP_KEY)))),
    ]),
  );
  const perpsOn = labOn(PERPS_LAB_KEY);
  page.append(
    section('Labs', [
      row('Perps preview', 'Perpetual markets. Shows Perps in the menu.', toggle(perpsOn, 'Perps preview', () => flipLab(PERPS_LAB_KEY))),
      row('Perps on the test network', 'Trade perps with play money, to try it out. Reopen Perps after switching.', toggle(labOn(PERPS_TESTNET_KEY), 'Perps on the test network', () => flipLab(PERPS_TESTNET_KEY))),
    ]),
  );
  page.append(
    section('Help and about', [
      link('Contact support', 'Ask a question or report a problem', '/contact'),
      row('Take a tour', 'A short walk through the wallet', null, then(() => press('[data-tour-menu]'))),
      link('Terms of service', 'The terms of using Aretia', '/terms'),
      link('Privacy policy', 'What Aretia keeps and why', '/privacy'),
    ]),
  );
  page.append(el('p', 'wst__foot', 'Aretia never holds your keys. Settings here are kept on this device only.'));
  return page;
}

export function openSettings(): void {
  openInsight({ label: 'Settings', el: settingsPage() });
}
