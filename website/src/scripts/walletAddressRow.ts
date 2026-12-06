import { systemShare } from './walletShareButton';
import './walletAddressRow.css';

const COPY = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15"/></svg>';
const DONE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const SHARE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13"/></svg>';

/** An address with copy and share icons right beside it (deposit and receive screens). */
export function addressRow(addrEl: HTMLElement, address: string, share: { title: string; text: string }): HTMLElement {
  const row = document.createElement('div');
  row.className = 'wapp-addrrow';
  const icon = (svg: string, label: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wapp-addrrow__btn';
    b.innerHTML = svg;
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  };
  const copy = icon(COPY, 'Copy address');
  copy.addEventListener('click', () => {
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(address).then(() => {
      copy.innerHTML = DONE;
      copy.setAttribute('aria-label', 'Copied');
      setTimeout(() => { copy.innerHTML = COPY; copy.setAttribute('aria-label', 'Copy address'); }, 1500);
    }, () => undefined);
  });
  const sh = icon(SHARE, 'Share address');
  sh.addEventListener('click', async () => {
    if ((await systemShare(share)) === 'unavailable') copy.click();
  });
  row.append(addrEl, copy, sh);
  return row;
}
