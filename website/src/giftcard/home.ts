/**
 * The GiftCard entry on the wallet's home page: a card that opens #/giftcard, with the number of received gifts not yet opened.
 * The count is read only when there is a saved Aretia profile session, and only from confirmed gifts (api/_giftcard.ts `stats`).
 */
import { installGiftStyles } from './styles.js';
import { ProfileClient } from '../profile/client.js';
import { GiftClient } from './client.js';
import { browserStorage } from '../swings/history.js';

export function mountGiftHome(slot: HTMLElement): { refresh(): void } {
  installGiftStyles();
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'gc-home';
  b.setAttribute('aria-label', 'Aretia GiftCard: give digital value instantly. Explore GiftCard.');
  const text = document.createElement('span');
  const kicker = document.createElement('span');
  kicker.className = 'gc-home__kicker';
  kicker.textContent = 'ARETIA GIFTCARD';
  const title = document.createElement('strong');
  title.textContent = 'Give digital value. Instantly.';
  const sub = document.createElement('small');
  sub.textContent = 'Send and receive USDC-backed gifts directly through Aretia.';
  const cta = document.createElement('span');
  cta.className = 'gc-home__cta';
  cta.textContent = 'Explore GiftCard';
  text.append(kicker, title, sub, document.createElement('br'), cta);
  const art = document.createElement('span');
  art.className = 'gc-home__art';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '26');
  svg.setAttribute('height', '26');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ['M20 12v9H4v-9', 'M2 7h20v5H2z', 'M12 22V7', 'M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z', 'M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  art.append(svg);
  const badge = document.createElement('span');
  badge.className = 'gc-home__badge';
  badge.hidden = true;
  b.append(text, art, badge);
  b.addEventListener('click', () => (location.hash = '#/giftcard'));
  slot.replaceChildren(b);
  slot.hidden = false;

  const refresh = (): void => {
    const session = new ProfileClient(browserStorage()).saved();
    if (!session) return void (badge.hidden = true);
    void new GiftClient(() => session.token).stats().then((s) => {
      badge.hidden = s.unseen === 0;
      badge.textContent = s.unseen === 1 ? '1 new gift' : `${s.unseen} new gifts`;
      b.setAttribute('aria-label', `Aretia GiftCard${s.unseen ? `, ${s.unseen} new gift${s.unseen === 1 ? '' : 's'} waiting` : ''}. Explore GiftCard.`);
    }).catch(() => (badge.hidden = true));
  };
  refresh();
  return { refresh };
}
