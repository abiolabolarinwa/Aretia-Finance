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
  cta.textContent = 'Send a gift';
  text.append(kicker, title, sub, cta);
  // A small fan of cards, like the GiftCard page's hero: Diamond and Gold behind, the dark $100 card in front.
  const art = document.createElement('span');
  art.className = 'gc-home__art';
  art.setAttribute('aria-hidden', 'true');
  for (const [cls, brand, amount] of [['gc-home__mini gc-home__mini--diamond', 'ARETIA · DIAMOND', ''], ['gc-home__mini gc-home__mini--gold', 'ARETIA · GOLD', ''], ['gc-home__mini gc-home__mini--front', 'ARETIA GIFTCARD', '$100']] as const) {
    const c = document.createElement('span');
    c.className = cls;
    const top = document.createElement('span');
    top.className = 'gc-home__mini-brand';
    top.textContent = brand;
    c.append(top);
    if (amount) {
      const a = document.createElement('span');
      a.className = 'gc-home__mini-amount';
      a.textContent = amount;
      const u = document.createElement('small');
      u.textContent = 'USDC';
      a.append(u);
      c.append(a);
    }
    art.append(c);
  }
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
