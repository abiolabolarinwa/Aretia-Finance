/**
 * The "Token details" part of the Launch forms (picture, description, website, X, Telegram) and the "before you sign" checklist, drawn
 * with textContent only. The state is in walletLaunchMeta.ts, the rules in ../swings/launchmeta/core.ts and the checklist text in
 * walletLaunchChecklist.ts. The same two functions serve the Solana and the Ethereum-style forms.
 */
import { DETAIL_LIMITS, IMAGE_RULES, type DetailIssue, type LaunchDetails } from '../swings/launchmeta/core.js';
import { NOT_SET_UP, chooseImage, clearImage, detailsState, setDetails, type LaunchUploader } from './walletLaunchMeta';
import type { Checklist } from './walletLaunchChecklist';

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A small line icon (24 by 24 view box), drawn with DOM calls. */
function icon(paths: string, size = 18): SVGSVGElement {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'lh-ico');
  for (const d of paths.split('|')) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}
export const LAUNCH_ICONS = {
  photo: 'M4 7.5A2.5 2.5 0 0 1 6.5 5h2l1.4-1.8h4.2L15.5 5h2A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z|M12 15.5a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6z',
  plus: 'M12 5v14M5 12h14',
  pencil: 'M4 20h4L19 9l-4-4L4 16z|M13.5 6.5l4 4',
  trash: 'M5 7h14|M10 7V5h4v2|M7 7l1 12h8l1-12',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M3 12h18|M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  x: 'M5 4l14 16M19 4L5 20',
  telegram: 'M21 4L3 11l6 2.2L18 7l-7 7.5.5 5.5 3-4 4.5 3.5z',
  text: 'M5 6h14M5 10h14M5 14h9M5 18h6',
} as const;

export interface DetailsOptions {
  idPrefix: string;
  issues: readonly DetailIssue[];
  /** Null where a picture cannot be stored (a test network, or a network with no way to prove who created the token). */
  uploader: LaunchUploader | null;
  /** Why the picture is not offered, when `uploader` is null. */
  noImageReason?: string;
  /** One line about when the picture is published, shown under the picker. */
  imageNote?: string;
}

export function detailsFields(o: DetailsOptions): HTMLElement {
  const st = detailsState();
  const box = h('section', 'lh-det');
  box.append(h('span', 'wapp__eyebrow lh-det__head', 'Token details (optional)'));

  const top = h('div', 'lh-det__top');
  // ---- picture: a round avatar you tap to choose, with a pencil badge to change it and a bin badge to remove it.
  const pick = h('div', 'lh-det__pick');
  const input = h('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/gif';
  input.id = `${o.idPrefix}-image`;
  input.className = 'lh-det__file';
  const thumb = h('label', `lh-det__thumb${st.image ? ' has-image' : ''}`);
  thumb.htmlFor = input.id;
  thumb.setAttribute('aria-label', st.image ? 'Change the picture' : 'Choose a picture');
  if (st.image) {
    const img = h('img');
    img.alt = '';
    img.src = st.image.previewUrl;
    thumb.append(img);
  } else thumb.append(icon(LAUNCH_ICONS.photo, 30));
  // The badge on the circle says what a tap does: add (+) or change (pencil). It is part of the same tap target.
  const label = h('span', 'lh-det__choose');
  label.setAttribute('aria-hidden', 'true');
  label.append(icon(st.image ? LAUNCH_ICONS.pencil : LAUNCH_ICONS.plus, 14));
  thumb.append(label);
  const remove = h('button', 'lh-det__remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove the picture');
  remove.title = 'Remove the picture';
  remove.append(icon(LAUNCH_ICONS.trash, 14));
  remove.hidden = !st.image;
  remove.addEventListener('click', clearImage);
  const note = h('p', 'wapp__fine lh-det__note', `JPG, PNG or GIF · up to ${IMAGE_RULES.maxBytes / 1024 / 1024} MB · square looks best`);
  const status = h('p', 'wapp__fine lh-det__status');
  status.setAttribute('role', 'status');
  const problem = st.imageProblem ?? o.issues.find((i) => i.field === 'image')?.message;
  if (problem) {
    status.textContent = problem;
    status.classList.add('is-bad');
    status.setAttribute('role', 'alert');
  } else if (st.image) status.textContent = `${st.image.size < 1024 * 1024 ? `${Math.max(1, Math.round(st.image.size / 1024))} KB` : `${(st.image.size / 1024 / 1024).toFixed(1)} MB`} ${st.image.type.replace('image/', '').toUpperCase()}. ${o.imageNote ?? ''}`.trim();
  const disable = (): void => {
    input.disabled = true;
    thumb.classList.add('is-disabled');
  };
  if (!o.uploader) {
    disable();
    status.textContent = o.noImageReason ?? NOT_SET_UP;
  } else {
    // Asked once; until the answer is in, the picker is usable so a fast tap is not lost.
    void o.uploader.status().then((ok) => {
      if (ok || !input.isConnected) return;
      disable();
      status.classList.add('is-bad');
      status.textContent = NOT_SET_UP + '. Everything else on this page still works.';
      if (detailsState().image) clearImage();
    });
  }
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void chooseImage(file);
  });
  pick.append(input, thumb, remove);
  const side = h('div', 'lh-det__side');
  // The status line is always there (a check that answers later writes into it); it takes no room while empty.
  side.append(h('strong', 'lh-det__ptitle', st.image ? 'Token picture' : 'Add a picture'), note, status);
  const picker = h('div', 'lh-det__picker');
  picker.append(pick, side);
  top.append(picker);

  // ---- description
  const descWrap = h('div', 'wapp-ln__field');
  const dl = h('label', 'wapp__eyebrow lh-det__dlabel', 'Description');
  dl.htmlFor = `${o.idPrefix}-description`;
  const ta = h('textarea', 'wapp__input lh-det__desc');
  ta.id = `${o.idPrefix}-description`;
  ta.rows = 3;
  ta.maxLength = DETAIL_LIMITS.descriptionMax + 200;
  ta.value = st.details.description;
  ta.placeholder = 'What is this token for?';
  const count = h('p', 'wapp__fine lh-det__count', `${[...ta.value].length}/${DETAIL_LIMITS.descriptionMax}`);
  ta.addEventListener('input', () => {
    count.textContent = `${[...ta.value].length}/${DETAIL_LIMITS.descriptionMax}`;
    setDetails({ description: ta.value });
  });
  descWrap.append(dl, ta);
  const dIssue = o.issues.find((i) => i.field === 'description');
  if (dIssue) {
    ta.setAttribute('aria-invalid', 'true');
    const p = h('p', 'wapp-ln__problem', dIssue.message);
    p.setAttribute('role', 'alert');
    descWrap.append(p);
  } else descWrap.append(count);
  top.append(descWrap);
  box.append(top);

  // ---- links
  const links = h('div', 'lh-det__links');
  const link = (field: keyof Pick<LaunchDetails, 'website' | 'x' | 'telegram'>, text: string, placeholder: string, glyph: string): void => {
    const wrap = h('div', 'wapp-ln__field lh-det__link');
    const lab = h('label', 'lh-det__lico');
    lab.setAttribute('aria-label', text);
    lab.title = text;
    lab.append(icon(glyph, 18));
    lab.htmlFor = `${o.idPrefix}-${field}`;
    const el = h('input', 'wapp__input wapp-mono');
    el.id = `${o.idPrefix}-${field}`;
    el.type = 'url';
    el.inputMode = 'url';
    el.autocomplete = 'off';
    el.spellcheck = false;
    el.placeholder = placeholder;
    el.value = detailsState().details[field];
    el.addEventListener('input', () => setDetails({ [field]: el.value } as Partial<LaunchDetails>));
    wrap.append(lab, el);
    const issue = o.issues.find((i) => i.field === field);
    if (issue) {
      el.setAttribute('aria-invalid', 'true');
      const p = h('p', 'wapp-ln__problem', issue.message);
      p.setAttribute('role', 'alert');
      wrap.append(p);
    }
    links.append(wrap);
  };
  link('website', 'Website', 'Website · https://…', LAUNCH_ICONS.globe);
  link('x', 'X', 'X · https://x.com/…', LAUNCH_ICONS.x);
  link('telegram', 'Telegram', 'Telegram · https://t.me/…', LAUNCH_ICONS.telegram);
  links.prepend(h('span', 'wapp__eyebrow lh-det__dlabel', 'Links'));
  box.append(links);
  box.append(h('p', 'wapp__fine', 'Public for good once the token exists: anyone can read the picture, description and links. Only https links are kept. Aretia stores the picture and a small details file for you; the name, symbol and supply are on the token itself.'));
  return box;
}

/** The "before you sign" checklist: three short lists and the cost, with the total last. */
export function checklistBox(c: Checklist, heading = 'Before you sign'): HTMLElement {
  const box = h('section', 'lh-check');
  box.setAttribute('aria-label', heading);
  box.append(h('h3', 'lh-check__h', heading));
  const group = (title: string, items: string[], cls: string): void => {
    const ul = h('ul', `lh-check__list ${cls}`);
    for (const t of items) ul.append(h('li', '', t));
    box.append(h('span', 'lh-check__t', title), ul);
  };
  group('Locked for good', c.locked, 'is-locked');
  const dl = h('dl', 'lh-check__cost');
  for (const l of c.cost) {
    const d = h('div', l.total ? 'is-total' : '');
    d.append(h('dt', '', l.label), h('dd', '', l.value));
    dl.append(d);
  }
  box.append(h('span', 'lh-check__t', 'What it costs'), dl, h('p', 'lh-check__fine', c.costNote));
  group('What you keep', c.keeps, 'is-keep');
  box.append(h('p', 'lh-check__fine', 'This is a list of what the transaction does, not a promise about any token. Aretia has not audited or endorsed it.'));
  return box;
}
