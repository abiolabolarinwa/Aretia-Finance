/**
 * Aretia usernames for everyone (owner decision 2026-12-09): after a person connects or signs in, they are asked to choose an
 * @username, which is attached to their wallet through the profile they already get for GiftCard (api/_profiles.ts). People can then
 * be paid by @username in Pay, as well as by address. Choosing one costs nothing: the wallet signs a free message, never a transaction.
 *
 * Required (owner decision 2026-12-09): after first sign-in a full-screen step asks for the username and cannot be skipped. Only when
 * Aretia itself cannot be reached is "Try again later" offered, so nobody is locked out of their wallet by an outage.
 * From Settings the same screen opens as a sheet that can be closed.
 */
import type { Signer } from '../swings/account/client.js';
import { browserStorage } from '../swings/history.js';
import { ProfileClient, ProfileError, usernameOn, walletOn, type ProfileSession } from './client.js';
import { checkUsername, USERNAME_MAX } from './username.js';

let signerFn: () => Signer | null = () => null;
/** The wallet page hands over how to sign with the connected wallet (the same signer referrals and account sync use). */
export function registerProfileSigner(fn: () => Signer | null): void {
  signerFn = fn;
}

const SKIP_KEY = 'aretia-username-later';
/** The part before the @ of the email someone signed in with, kept only on this device to suggest a username. */
export const HINT_KEY = 'aretia-username-hint';
const client = (): ProfileClient => new ProfileClient(browserStorage());

/** A profile session for the wallet connected now: the saved one when it belongs to this wallet, otherwise a fresh sign-in. */
async function sessionFor(sg: Signer): Promise<ProfileSession> {
  const c = client();
  const saved = ownSession(sg);
  if (saved) return saved;
  // Never link: a profile saved on this device by someone else (another wallet, another person) must not gain this wallet.
  c.forget();
  return c.signIn(sg, false);
}

/** The saved profile session only when it was signed in with exactly this wallet; never another wallet's on the same device. */
function ownSession(sg: Signer): ProfileSession | null {
  const s = client().saved();
  if (!s || s.network !== sg.family) return null;
  return (sg.family === 'evm' ? s.address.toLowerCase() === sg.address.toLowerCase() : s.address === sg.address) ? s : null;
}

/** The username of the wallet connected now, as far as this device knows (null when none, or when it is another wallet's). */
export function currentUsername(): string | null {
  const sg = signerFn();
  return sg ? (ownSession(sg)?.profile.username ?? usernameOn(sg.address)) : null;
}

/** A suggested username: the email's first part, cleaned, when that is a valid name. */
export function suggestUsername(hint: string | null): string {
  if (!hint) return '';
  const s = hint.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, USERNAME_MAX).replace(/_$/, '');
  const c = checkUsername(s);
  return c.ok ? c.username : '';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const CSS = `
.aun{position:fixed;inset:0;z-index:2147483000;display:grid;align-items:end;justify-items:center;background:rgba(0,0,0,.55);animation:aun-in .2s ease-out}
@media (min-width:721px){.aun{align-items:center}}
@keyframes aun-in{from{opacity:0}}
.aun__box{width:min(440px,100%);box-sizing:border-box;padding:24px 20px calc(20px + env(safe-area-inset-bottom));border-radius:24px 24px 0 0;background:var(--color-bg,#fff);color:var(--color-strong,#0f172a);display:grid;gap:12px;animation:aun-up .25s cubic-bezier(.2,.8,.2,1)}
@media (min-width:721px){.aun__box{border-radius:24px}}
@keyframes aun-up{from{transform:translateY(24px)}}
@media (prefers-reduced-motion:reduce){.aun,.aun__box{animation:none}}
.aun__badge{width:52px;height:52px;border-radius:16px;display:grid;place-items:center;font-size:26px;font-weight:800;color:#fff;background:linear-gradient(150deg,#2563eb,#1e40af)}
.aun h2{margin:0;font-size:22px;line-height:1.2}
.aun p{margin:0;font-size:14px;line-height:1.45;color:var(--color-muted,#64748b)}
.aun__field{display:flex;align-items:center;gap:2px;padding:0 14px;border-radius:14px;background:var(--color-bg-alt,#f4f4f5);border:1.5px solid transparent}
.aun__field:focus-within{border-color:var(--color-brand,#2563eb)}
.aun__field span{font-weight:700;color:var(--color-muted,#64748b)}
.aun__field input{flex:1;min-width:0;padding:14px 0;border:0;background:transparent;color:inherit;font:inherit;font-size:17px;font-weight:600;outline:none}
.aun__msg{min-height:18px;font-size:13px}
.aun__msg.is-bad{color:#dc2626}
.aun__msg.is-ok{color:#16a34a}
.aun__go{font:inherit;font-weight:700;font-size:16px;padding:15px;border:0;border-radius:16px;background:var(--color-brand,#2563eb);color:#fff;cursor:pointer}
.aun__go:disabled{opacity:.5;cursor:default}
.aun__later{font:inherit;font-size:14px;padding:6px;border:0;background:none;color:var(--color-muted,#64748b);cursor:pointer}
.aun__fine{font-size:12px!important}
.aun__wallets{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.aun__wallets li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:12px;background:var(--color-bg-alt,#f4f4f5);font-size:13px;font-family:ui-monospace,Menlo,Consolas,monospace}
.aun__wallets small{color:var(--color-muted,#64748b);font-family:inherit}
.aun__rm{font:inherit;font-size:12px;font-weight:600;padding:5px 10px;border:0;border-radius:999px;background:#fee2e2;color:#b91c1c;cursor:pointer}
.aun--full{align-items:center;background:var(--color-bg,#fff)}
.aun--full .aun__box{border-radius:0;box-shadow:none;padding-top:max(32px,env(safe-area-inset-top));align-content:center;min-height:100%;width:min(440px,100%)}
.aun--full .aun__badge{width:64px;height:64px;font-size:32px;border-radius:20px}
.wapp-at-note{margin:6px 0 0;font-size:13px;color:var(--color-muted,#64748b)}
.wapp-at-note.is-bad{color:#dc2626}
`;
function css(): void {
  if (document.getElementById('aretia-username-css')) return;
  const s = el('style');
  s.id = 'aretia-username-css';
  s.textContent = CSS;
  document.head.append(s);
}

let open = false;
/** The "Choose your username" sheet. Resolves true when a username was saved. */
export function askUsername(required = false): Promise<boolean> {
  if (open) return Promise.resolve(false);
  open = true;
  css();
  return new Promise((done) => {
    const wrap = el('div', required ? 'aun aun--full' : 'aun');
    const box = el('div', 'aun__box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Choose your username');
    const field = el('label', 'aun__field');
    const input = el('input');
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    input.spellcheck = false;
    input.maxLength = USERNAME_MAX;
    input.placeholder = 'yourname';
    let hint: string | null = null;
    try {
      hint = localStorage.getItem(HINT_KEY);
    } catch {
      // no suggestion
    }
    input.value = suggestUsername(hint);
    field.append(el('span', '', '@'), input);
    const msg = el('p', 'aun__msg');
    const go = el('button', 'aun__go', 'Claim my username');
    go.type = 'button';
    const later = el('button', 'aun__later', required ? 'Try again later' : 'Close');
    later.type = 'button';
    // Required: no way past it, except when Aretia could not be reached (shown after such an error).
    later.hidden = required;
    box.append(
      el('div', 'aun__badge', '@'),
      el('h2', '', required ? 'One last step: choose your username' : 'Choose your username'),
      el('p', '', 'Friends can send you USDC, USDT and GiftCards to your @username instead of a long address.'),
      field,
      msg,
      go,
      el('p', 'aun__fine', 'Your wallet signs a free message to attach it (not a transaction). You can change it once every 30 days.'),
      later,
    );
    // From Settings: the wallets on this username, with Remove for any but the one signed in with (a wallet added by mistake).
    const sgNow = signerFn();
    const mine = !required && sgNow ? ownSession(sgNow) : null;
    if (mine?.profile.username) {
      input.value = mine.profile.username;
      const list = el('ul', 'aun__wallets');
      const drawWallets = (ws: { network: 'evm' | 'solana'; address: string }[]): void => {
        list.replaceChildren();
        for (const w of ws) {
          const li = el('li');
          li.append(el('span', '', `${w.network === 'solana' ? 'Solana' : 'Ethereum-style'} · ${w.address.slice(0, 6)}…${w.address.slice(-4)}`));
          const isOwn = w.network === mine.network && (w.network === 'evm' ? w.address.toLowerCase() === mine.address.toLowerCase() : w.address === mine.address);
          if (isOwn) li.append(el('small', '', 'this wallet'));
          else {
            const rm = el('button', 'aun__rm', 'Remove');
            rm.type = 'button';
            rm.addEventListener('click', () => {
              rm.disabled = true;
              void client()
                .unlink(mine, w)
                .then((p) => drawWallets(p.wallets))
                .catch((e) => {
                  rm.disabled = false;
                  msg.className = 'aun__msg is-bad';
                  msg.textContent = e instanceof ProfileError ? e.message : 'That wallet could not be removed. Try again.';
                });
            });
            li.append(rm);
          }
          list.append(li);
        }
      };
      drawWallets(mine.profile.wallets);
      box.insertBefore(el('p', 'aun__fine', `Wallets on @${mine.profile.username}. Remove any that is not yours.`), later);
      box.insertBefore(list, later);
    }
    wrap.append(box);
    document.body.append(wrap);
    const close = (saved: boolean): void => {
      wrap.remove();
      open = false;
      done(saved);
    };
    const check = (): boolean => {
      const c = checkUsername(input.value);
      msg.className = `aun__msg ${c.ok ? '' : input.value ? 'is-bad' : ''}`;
      msg.textContent = c.ok || !input.value ? '' : c.reason;
      go.disabled = !c.ok;
      return c.ok;
    };
    input.addEventListener('input', () => {
      input.value = input.value.toLowerCase().replace(/^@/, '');
      check();
    });
    check();
    later.addEventListener('click', () => {
      try {
        if (required) sessionStorage.setItem(SKIP_KEY, '1');
      } catch {
        // asked again on the next check
      }
      close(false);
    });
    const submit = async (): Promise<void> => {
      if (!check()) return;
      const sg = signerFn();
      if (!sg) {
        msg.className = 'aun__msg is-bad';
        msg.textContent = 'Sign up or sign in first to claim your username.';
        // Opens the sign-in, so the person can do it straight away.
        document.querySelector<HTMLButtonElement>('header.nav .aw-connect-btn')?.click();
        return;
      }
      go.disabled = true;
      go.textContent = 'Confirm in your wallet…';
      try {
        const s = await sessionFor(sg);
        // Already chose one (on another device, or in GiftCard): nothing to change.
        if (s.profile.username && (required || s.profile.username === input.value || (s.profile.usernameChangeAfter ?? 0) > Date.now())) {
          msg.className = 'aun__msg is-ok';
          const when = (s.profile.usernameChangeAfter ?? 0) > Date.now() && s.profile.username !== input.value ? ` You can change it after ${new Date(s.profile.usernameChangeAfter!).toLocaleDateString()}.` : '';
          msg.textContent = `This wallet is already @${s.profile.username}.${when}`;
          input.value = s.profile.username;
          setTimeout(() => close(true), when ? 4000 : 900);
          return;
        }
        go.textContent = 'Saving…';
        const p = await client().setUsername(s, input.value);
        msg.className = 'aun__msg is-ok';
        msg.textContent = `You are @${p.username}`;
        setTimeout(() => close(true), 900);
      } catch (e) {
        go.disabled = false;
        go.textContent = 'Claim my username';
        msg.className = 'aun__msg is-bad';
        console.warn('[username] claim failed', e);
        if (required && (!(e instanceof ProfileError) || e.status === 0 || e.status >= 500)) later.hidden = false;
        const text = String((e as Error)?.message ?? e);
        msg.textContent = e instanceof ProfileError ? e.message : /reject|declin|denied/i.test(text) ? 'The signature was declined, so nothing was saved.' : `That did not work (${text.slice(0, 120)}). Please try again.`;
      }
    };
    go.addEventListener('click', () => void submit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void submit();
    });
    setTimeout(() => input.focus(), 50);
  });
}

/** True when this device's saved profile belongs to the connected wallet and already has a username. */
function hasUsername(sg: Signer): boolean {
  // A username claimed with this wallet on this device is remembered per wallet (usernameOn), even after signing out and back in:
  // someone who has claimed theirs is never asked again.
  return Boolean(ownSession(sg)?.profile.username) || Boolean(usernameOn(sg.address));
}

/**
 * Asks for a username once a wallet is connected and the person has none yet on this device. Checks every few seconds, so it also
 * catches a wallet connected later; never while the sign-in screen is up, and not again after "Not now" until the app is reopened.
 */
/** Wallets whose background sign-in was tried on this page load (a refusal in the wallet is never asked again here). */
const sessionTried = new Set<string>();
/**
 * Owner, 2026-12-20: once someone is signed in to Aretia, GiftCard must not ask them to continue again. A person who already has a
 * username gets the Aretia session right after sign-in, in the background, with the same free message the username step uses.
 */
function ensureSession(sg: Signer): void {
  if (ownSession(sg) || sessionTried.has(sg.address)) return;
  sessionTried.add(sg.address);
  void sessionFor(sg).catch(() => undefined);
}

export function initOnboarding(): void {
  let asked = false;
  let wasConnected = false;
  const tick = (): void => {
    // Logging out of the wallet logs the username out too: a disconnect (seen on this page) or a different wallet drops the saved session.
    const now = signerFn();
    if (now) wasConnected = true;
    if (now) void import('../lib/records').then((r) => r.recordWallet(now.address, now.family));
    if ((!now && wasConnected) || (now && client().saved() && !ownSession(now))) {
      client().forget();
      if (!now) wasConnected = false;
    }
    if (asked || open) return;
    try {
      if (sessionStorage.getItem(SKIP_KEY) === '1') return; // only after Aretia could not be reached
    } catch {
      // ask anyway
    }
    // Not while the sign-in screen or a sign-in sheet is open (the welcome screen is always on the page, shown only by html[data-signin]).
    if (document.documentElement.hasAttribute('data-signin') || document.querySelector('.aem, .aes')) return;
    const sg = signerFn();
    if (!sg) return;
    if (hasUsername(sg)) return ensureSession(sg);
    asked = true;
    void askUsername(true).then(() => (asked = false));
  };
  setInterval(tick, 2500);
  setTimeout(tick, 1200);
  initPayByUsername();
}

/**
 * Pay to @username: when the recipient box holds "@name", the name is looked up (a signed-in profile is needed for lookups) and
 * replaced by that person's wallet on the chosen network before the form's own checks run, so the review shows the real address.
 */
function initPayByUsername(): void {
  const form = document.querySelector<HTMLFormElement>('[data-send-form]');
  const to = form?.querySelector<HTMLInputElement>('[data-send-to]');
  if (!form || !to) return;
  css();
  to.placeholder = 'Address, @username or email';
  const note = el('p', 'wapp-at-note');
  note.hidden = true;
  to.after(note);
  const say = (text: string, bad = false): void => {
    note.hidden = !text;
    note.textContent = text;
    note.classList.toggle('is-bad', bad);
  };
  to.addEventListener('input', () => say(''));
  let resolved = false;
  form.addEventListener(
    'submit',
    (e) => {
      const raw = to.value.trim();
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
      if (resolved || (!/^@/.test(raw) && !isEmail)) {
        resolved = false;
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (isEmail) return void payEmail(raw);
      const name = checkUsername(raw);
      if (!name.ok) return say(`@${raw.slice(1)} is not a valid username.`, true);
      const network = form.querySelector<HTMLSelectElement>('[data-send-network]')?.value ?? 'solana';
      const family = network === 'solana' ? 'solana' : 'evm';
      const sg = signerFn();
      if (!sg) return say('Connect your wallet to send to a username.', true);
      say(`Finding @${name.username}… your wallet may ask you to sign a free message.`);
      void (async () => {
        try {
          const s = await sessionFor(sg);
          const found = (await client().lookup(s, `@${name.username}`)).find((p) => p.username === name.username);
          if (!found) return say(`No one on Aretia has the username @${name.username}.`, true);
          if (found.self) return say('That is your own username.', true);
          const address = walletOn(found, family);
          if (!address) return say(`@${name.username} has no ${family === 'solana' ? 'Solana' : 'Ethereum-style'} wallet on Aretia. Ask them for an address, or switch network.`, true);
          to.value = address;
          say(`Sending to @${name.username} · ${address.slice(0, 6)}…${address.slice(-4)}`);
          resolved = true;
          form.requestSubmit();
        } catch (x) {
          say(x instanceof ProfileError ? x.message : 'The username could not be looked up. Please try again.', true);
        }
      })();
    },
    true,
  );

  /** Pay to an email: that email's Aretia wallet (made in advance if they are not on Aretia yet), then a note to tell them. */
  async function payEmail(email: string): Promise<void> {
    const network = form!.querySelector<HTMLSelectElement>('[data-send-network]')?.value ?? 'solana';
    const family = network === 'solana' ? 'solana' : 'evm';
    const sg = signerFn();
    if (!sg) return say('Connect your wallet to send to an email.', true);
    say(`Finding the Aretia wallet for ${email}… your wallet may ask you to sign a free message.`);
    try {
      const s = await sessionFor(sg);
      const res = await fetch('/api/email-wallet', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` }, body: JSON.stringify({ op: 'resolve', email }) });
      const b = (await res.json().catch(() => null)) as { evm?: string | null; solana?: string | null; message?: string } | null;
      if (!res.ok || !b) return say(b?.message ?? 'Sending to an email is not available right now.', true);
      const address = family === 'solana' ? b.solana : b.evm;
      if (!address) return say(`No ${family === 'solana' ? 'Solana' : 'Ethereum-style'} wallet could be made for that email. Try another network.`, true);
      to!.value = address;
      say(`Sending to ${email}'s Aretia wallet · ${address.slice(0, 6)}…${address.slice(-4)}. They get it by signing in to Aretia with this email.`);
      const tell = document.createElement('a');
      tell.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('I sent you money on Aretia')}&body=${encodeURIComponent('I sent you some money on Aretia. Sign in at https://aretiafinance.com/wallet with this email address to see it.')}`;
      tell.textContent = ' Let them know by email';
      note.append(tell);
      resolved = true;
      form!.requestSubmit();
    } catch (x) {
      say(x instanceof ProfileError ? x.message : 'The email could not be looked up. Please try again.', true);
    }
  }
}
