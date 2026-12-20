/**
 * The loading state of the whole site: the Aretia Finance logo, breathing gently while
 * something loads. The mark is /assets/logo-mark.svg. The styles are in styles/global.css (.aretia-mark).
 *
 * Two ways in:
 *  - `loadingBlock(text)` / `markSvg(size)` for a place that wants a loader on purpose;
 *  - `startLoadingMarks()` (see loadingMarks.ts), which puts the mark beside any "Loading…", "Checking…", "Searching…" style
 *    message the pages already show, so every loading state looks the same without each one being rewritten.
 */

/** The current Aretia logo (the blue round mark, PR 798). The loader used to draw the old navy tile; it now shows this file. */
export const MARK_SRC = '/assets/logo-mark.svg';

/** The logo as markup for a loader, breathing gently (styles in global.css). `size` is in pixels, or any CSS length when a string. */
export function markSvg(size: number | string = 40): string {
  const s = typeof size === 'number' ? `${size}px` : size;
  return `<img class="aretia-mark" src="${MARK_SRC}" alt="" aria-hidden="true" draggable="false" style="width:${s};height:${s}">`;
}

/**
 * Phones: grey placeholder rows in the shape of token rows (picture, two lines, a figure on the right), with a soft shimmer, while a
 * token list loads. `label` is read to screen readers only.
 */
export function listSkeleton(rows = 8, label = 'Loading…'): HTMLElement {
  const box = document.createElement('div');
  box.className = 'aretia-skel';
  box.setAttribute('role', 'status');
  const sr = document.createElement('span');
  sr.className = 'aretia-skel__label';
  sr.textContent = label;
  box.append(sr);
  for (let i = 0; i < rows; i++) {
    const row = document.createElement('div');
    row.className = 'aretia-skel__row';
    row.setAttribute('aria-hidden', 'true');
    for (const part of ['pic', 'line', 'short', 'figure']) {
      const s = document.createElement('span');
      s.className = `aretia-skel__${part}`;
      row.append(s);
    }
    box.append(row);
  }
  return box;
}

/**
 * A loading placeholder for a whole area: the mark above a line of text, centred, announced to screen readers as a status.
 * Used where a list or chart has nothing to show yet.
 */
/** `fill` makes the block take the height of the area it is in and centre itself there, for a whole page or list with nothing yet to show. */
export function loadingBlock(text = 'Loading…', size = 44, fill = false): HTMLElement {
  // Content on its way: skeleton rows (owner 2026-12-14). A step that waits on the person or the network keeps the mark.
  if (/^(?:Loading|Looking|Reading|Searching|Fetching|Finding|Getting|Refreshing)\b/.test(text.trim())) return listSkeleton(fill ? 8 : 4, text);
  const box = document.createElement('div');
  box.className = fill ? 'aretia-loading aretia-loading--block aretia-loading--fill' : 'aretia-loading aretia-loading--block';
  box.setAttribute('role', 'status');
  box.insertAdjacentHTML('afterbegin', markSvg(size));
  const label = document.createElement('span');
  label.className = 'aretia-loading__text';
  label.textContent = text;
  box.append(label);
  return box;
}
