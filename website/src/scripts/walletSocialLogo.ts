/**
 * Pictures on the Social page (owner 2026-12-13): every token shows its logo, and every person starts with the Aretia logo.
 * A token's logo is what the index gave, else what this browser already knows (logos.ts), else looked up in one batch per network
 * (DexScreener, then Trust Wallet's open collection) and put in place when it arrives. Letters only while nothing is found.
 */
import type { ChainId } from '../swings/core/types.js';
import { cachedLogo, ensureLogos, fallbackLogo, logoKey, nativeLogo } from '../swings/tokens/logos.js';

/** The picture every person has until they choose their own. */
export const DEFAULT_AVATAR = '/assets/logo-mark.png';

export function userAvatar(cls = 'wso-ava'): HTMLImageElement {
  const img = document.createElement('img');
  img.className = `${cls} is-aretia`;
  img.src = DEFAULT_AVATAR;
  img.alt = '';
  img.width = 38;
  img.height = 38;
  return img;
}

const ok = (u: string | null | undefined): u is string => !!u && (/^https:\/\//.test(u) || u.startsWith('/'));

function picture(url: string, cls: string, letters: HTMLElement, fallback: string | null): HTMLImageElement {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.addEventListener('error', () => {
    if (fallback && img.src !== fallback && !img.dataset.fellBack) {
      img.dataset.fellBack = '1';
      img.src = fallback;
    } else img.replaceWith(letters);
  });
  return img;
}

const pending = new Map<ChainId, Set<string>>();
let timer: ReturnType<typeof setTimeout> | null = null;

function lookUpSoon(chain: ChainId, address: string): void {
  let set = pending.get(chain);
  if (!set) pending.set(chain, (set = new Set()));
  set.add(address);
  timer ??= setTimeout(() => {
    timer = null;
    const jobs = [...pending];
    pending.clear();
    for (const [c, addrs] of jobs) {
      void ensureLogos(c, [...addrs]).then(() => {
        for (const a of addrs) {
          const k = logoKey(c, a);
          const url = cachedLogo(c, a) ?? fallbackLogo(c, a);
          if (!url) continue;
          document.querySelectorAll<HTMLElement>(`[data-logo-key="${CSS.escape(k)}"]`).forEach((n) => {
            n.replaceWith(picture(url, n.className.replace(' is-letters', ''), n, null));
          });
        }
      });
    }
  }, 250);
}

/** A token's logo: the given picture, a known one, or letters that turn into the logo once it is found. */
export function tokenLogo(chain: ChainId, address: string, symbol: string, given: string | null, cls = 'wso-logo'): HTMLElement {
  const letters = document.createElement('span');
  letters.className = `${cls} is-letters`;
  letters.textContent = (symbol || '?').slice(0, 2).toUpperCase();
  const fb = address ? fallbackLogo(chain, address) : null;
  const known = ok(given) ? given : address ? (nativeLogo(chain, address) ?? cachedLogo(chain, address)) : null;
  if (known) return picture(known, cls, letters, fb);
  if (!address) return letters;
  letters.dataset.logoKey = logoKey(chain, address);
  lookUpSoon(chain, address);
  return letters;
}
