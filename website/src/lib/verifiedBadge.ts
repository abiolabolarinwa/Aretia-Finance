/**
 * The "Verified by Aretia" badge as a DOM element, for the wallet, Radar, the Launch screens and the token page.
 *
 *   import { verifiedBadge } from '../lib/verifiedBadge';
 *   const badge = verifiedBadge('solana', mint);      // an HTMLElement, or null when the token is not on the list
 *   if (badge) row.append(badge);
 *
 * The badge is a button: a tooltip on hover, and a dialog on click or tap that says exactly what was checked and what it is not
 * (the wording is in src/lib/verified.ts and website/docs/verified-badge.md). It styles itself, so it needs no stylesheet from the
 * page it is put in. Everything is set with textContent.
 */
import { VERIFIED } from '../data/verified';
import { CHECKS, DEFINITION, SHORT_DEFINITION, dateText, verifiedFor, type VerifiedEntry } from './verified';
import { aretiaCheckedAt } from './aretiaChecks';

const STYLE_ID = 'aretia-verified-style';
const CSS = `
.avb{display:inline-grid;place-items:center;flex:none;width:1.1em;height:1.1em;margin:0 0 0 .3em;padding:0;border:0;background:none;color:inherit;vertical-align:-.15em;line-height:0}
button.avb{cursor:pointer}
.avb:focus-visible{outline:2px solid #9ad600;outline-offset:2px;border-radius:50%}
.avb svg{width:100%;height:100%;display:block}
.avb .avb-seal{fill:#c6f432}
.avb .avb-tick{fill:none;stroke:#0d1a00;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.avb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.avb-dlg{width:min(34rem,calc(100vw - 2rem));max-height:calc(100dvh - 2rem);padding:1.25rem 1.25rem 1rem;border:1px solid rgba(17, 17, 20, .15);border-radius:16px;color:#111114;background:#fff;box-shadow:0 24px 60px rgba(17, 17, 20, .3);overflow:auto}
.avb-dlg::backdrop{background:rgba(17, 17, 20, .45)}
.avb-dlg h2{margin:0 0 .4rem;font-size:1.15rem}
.avb-dlg h3{margin:1rem 0 .3rem;font-size:.8rem;letter-spacing:.04em;text-transform:uppercase;color:#5b5b5d}
.avb-dlg p,.avb-dlg li{font-size:.9rem;line-height:1.45}
.avb-dlg ul{margin:.2rem 0;padding-left:1.1rem}
.avb-dlg li span{display:block;color:#5b5b5d;font-size:.82rem}
.avb-dlg .avb-close{margin-top:1rem;padding:.55rem 1.1rem;border:0;border-radius:999px;font:600 .9rem inherit;font-family:inherit;color:#fff;background:#111114;cursor:pointer}
.avb-dlg a{color:inherit;text-decoration:underline;text-underline-offset:2px}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.append(s);
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
};

/** The check mark: a lemon-green seal with a dark tick, like the familiar verified mark. */
function tick(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const seal = document.createElementNS(NS, 'path');
  seal.setAttribute('class', 'avb-seal');
  seal.setAttribute('d', 'M12 1.5l2.4 1.8 3-.2 1 2.8 2.6 1.6-.8 2.9 1.3 2.6-2 2.3-.2 3-2.9.8-1.6 2.6-2.9-.8L12 22.5l-2.4-1.8-3 .2-1-2.8-2.6-1.6.8-2.9L2.5 11l2-2.3.2-3 2.9-.8 1.6-2.6 2.9.8z');
  const check = document.createElementNS(NS, 'path');
  check.setAttribute('class', 'avb-tick');
  check.setAttribute('d', 'M7.6 12.3l3 3 5.8-6.2');
  svg.append(seal, check);
  return svg;
}

/** The dialog for a token the owner gave the check by hand (no published evidence file): when, and what the check is not. */
export function checkDialog(at: number): HTMLDialogElement {
  const dlg = el('dialog');
  dlg.className = 'avb-dlg';
  dlg.setAttribute('aria-label', DEFINITION.title);
  const day = new Date(at).toISOString().slice(0, 10);
  dlg.append(el('h2', DEFINITION.title), el('p', `The Aretia team checked this token by hand and gave it the Aretia check on ${dateText(day)}. Only Aretia can give or remove it.`));
  dlg.append(el('h3', 'What it is not'));
  const nots = el('ul');
  for (const t of DEFINITION.doesNot) nots.append(el('li', t));
  dlg.append(nots, el('p', DEFINITION.paid));
  const more = el('p');
  const full = el('a', 'Full definition');
  full.href = '/verified';
  more.append(full);
  dlg.append(more);
  const close = el('button', 'Close');
  close.type = 'button';
  close.className = 'avb-close';
  close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.append(close);
  return dlg;
}

/** The dialog for one entry: what was checked, when, the evidence, and what the badge is not. */
export function verifiedDialog(entry: VerifiedEntry): HTMLDialogElement {
  const dlg = el('dialog');
  dlg.className = 'avb-dlg';
  dlg.setAttribute('aria-label', DEFINITION.title);
  dlg.append(el('h2', DEFINITION.title), el('p', `${DEFINITION.does} This token was checked on ${dateText(entry.date)}.`));
  dlg.append(el('h3', 'What was checked'));
  const checks = el('ul');
  for (const c of CHECKS) {
    const li = el('li', c.label);
    li.append(el('span', c.how));
    checks.append(li);
  }
  dlg.append(checks);
  dlg.append(el('h3', 'What it is not'));
  const nots = el('ul');
  for (const t of DEFINITION.doesNot) nots.append(el('li', t));
  dlg.append(nots, el('p', DEFINITION.paid));
  const ev = el('p');
  const a = el('a', 'See the evidence');
  a.href = entry.evidence;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  ev.append(a, document.createTextNode(' · '));
  const full = el('a', 'Full definition');
  full.href = '/verified';
  ev.append(full);
  dlg.append(ev);
  const close = el('button', 'Close');
  close.type = 'button';
  close.className = 'avb-close';
  close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.append(close);
  return dlg;
}

/**
 * The Aretia check for a token: a lemon-green check mark to put just after the token's name, or null when the token does not carry it.
 * A token carries it when it is on the hand-kept list (src/data/verified.ts) or when the owner gave it on the owner admin page.
 * By default it is a button that opens a dialog saying what it means and what it is not. Inside a row that is itself a button or a link,
 * pass `{ plain: true }`: it is then a label (still with the tooltip), because a button inside a button is not valid.
 * `list`, `now` and `ownerAt` are for tests.
 */
export function verifiedBadge(chain: string, token: string, opts: { plain?: boolean; list?: readonly VerifiedEntry[]; now?: number; ownerAt?: number | null } = {}): HTMLElement | null {
  const entry = verifiedFor(opts.list ?? VERIFIED, chain, token, opts.now ?? Date.now());
  const ownerAt = opts.ownerAt !== undefined ? opts.ownerAt : aretiaCheckedAt(chain, token);
  if (!entry && ownerAt === null) return null;
  ensureStyle();
  const when = entry ? dateText(entry.date) : dateText(new Date(ownerAt!).toISOString().slice(0, 10));
  const tip = entry ? `${SHORT_DEFINITION} Checked ${when}.` : `Verified by Aretia on ${when}. Not an audit, not an endorsement and not investment advice.`;
  const label = el('span', 'Verified by Aretia');
  label.className = 'avb-sr';
  if (opts.plain) {
    const s = el('span');
    s.className = 'avb';
    s.title = tip;
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', 'Verified by Aretia');
    s.append(tick());
    return s;
  }
  const b = el('button');
  b.type = 'button';
  b.className = 'avb';
  b.title = tip;
  b.setAttribute('aria-haspopup', 'dialog');
  b.append(tick(), label);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const dlg = entry ? verifiedDialog(entry) : checkDialog(ownerAt!);
    document.body.append(dlg);
    dlg.showModal();
  });
  return b;
}
