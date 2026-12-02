/**
 * Phones: the Markets overview (the 24H activity figures, market mood, rising or falling, busiest venues, top gainers, newly listed,
 * trending) is not laid out on the page. Instead a row of chips names each one, and tapping a chip opens it in a sheet from the
 * bottom of the screen. The cards themselves are the same elements the overview draws (moved into the sheet while it is open and put
 * back when it closes), so their figures and their tap-to-open token rows work as they do on a wider screen. Wider screens show the
 * overview as before and never see the chips (see the max-width 720px rules in wallet/index.astro).
 */
export interface Insight {
  label: string;
  el: HTMLElement;
}

/** The overview pieces in one Markets card, in page order, each with a short name for its chip. */
export function insightsOf(card: ParentNode): Insight[] {
  const out: Insight[] = [];
  // The 24H activity figures are not offered on phones (the owner asked for the list without them).
  const band = card.querySelector<HTMLElement>(':scope > .wapp-ov');
  band?.querySelectorAll<HTMLElement>('.wapp-ov__card, .wapp-ov__panel').forEach((el) => {
    const title = el.querySelector('.wapp-ov__title, .wapp-ov__ptitle')?.textContent?.trim();
    if (!title) return;
    const score = el.querySelector('.wapp-ov__score')?.textContent?.trim();
    out.push({ label: score ? `${title} ${score}` : title, el });
  });
  return out;
}

let sheet: { dialog: HTMLDialogElement; title: HTMLElement; body: HTMLElement } | null = null;
let restore: (() => void) | null = null;
let scrim: HTMLElement | null = null;

/** Closes the sheet (when something picked inside it is done). */
export function closeInsight(): void {
  closeSheet();
}

function closeSheet(): void {
  restore?.();
  restore = null;
  if (scrim) scrim.hidden = true;
  if (sheet?.dialog.open) {
    if (typeof sheet.dialog.close === 'function') sheet.dialog.close();
    else sheet.dialog.removeAttribute('open');
  }
}

function ensureSheet(): NonNullable<typeof sheet> {
  if (sheet) {
    if (!sheet.dialog.isConnected) document.body.append(...(scrim ? [scrim] : []), sheet.dialog);
    return sheet;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'wapp-ins-sheet';
  const head = document.createElement('div');
  head.className = 'wapp-ins-sheet__head';
  const title = document.createElement('strong');
  title.id = 'wapp-ins-title';
  dialog.setAttribute('aria-labelledby', title.id);
  // No Close button: a tap outside the sheet or Escape closes it, and the space goes to what the sheet shows.
  head.append(title);
  const body = document.createElement('div');
  body.className = 'wapp-ins-sheet__body';
  dialog.append(head, body);
  // A tap outside the sheet (on the dimmed page) closes it; Escape closes it through the dialog's own cancel.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeSheet();
  });
  dialog.addEventListener('close', () => {
    // The close event comes a moment after close(): if the sheet was opened again with something new in that moment, it is not undone.
    if (dialog.open) return;
    restore?.();
    restore = null;
  });
  // The sheet opens as an ordinary layer over a dimmed backdrop of its own (not as a modal dialog, which the browser always draws above
  // everything): the swap's confirm screen and the token list then open on top of it, as they must.
  scrim = document.createElement('div');
  scrim.className = 'wapp-ins-scrim';
  scrim.hidden = true;
  scrim.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => {
    // Escape closes the sheet unless something opened on top of it (the swap's own window handles its Escape).
    if (e.key === 'Escape' && sheet?.dialog.open && !document.querySelector('.wapp-ssh, .wapp-pk')) closeSheet();
  });
  document.body.append(scrim, dialog);
  addDragToClose(dialog, head, body);
  sheet = { dialog, title, body };
  return sheet;
}

/** How far down (px) the sheet must be pulled, or how fast (px/ms) it must be flicked, to close. */
export const DRAG_CLOSE_PX = 110;
export const FLICK_CLOSE_SPEED = 0.6;

/** Whether a pull of `dy` pixels released at `speed` (px/ms, downwards positive) closes the sheet. Pure. */
export function dragCloses(dy: number, speed: number): boolean {
  return dy > DRAG_CLOSE_PX || (dy > 24 && speed > FLICK_CLOSE_SPEED);
}

/**
 * The sheet can be pulled down to close, as on a phone: from its handle at any time, and from its content when that is scrolled to the
 * top (but not from a control: a button, a field or a slider keeps its own touch). It follows the finger, closes past a distance or on a
 * quick flick, and springs back otherwise.
 */
function addDragToClose(dialog: HTMLDialogElement, head: HTMLElement, body: HTMLElement): void {
  let startY = 0;
  let dy = 0;
  let id: number | null = null;
  let dragging = false;
  let fromBody = false;
  let trail: [number, number][] = [];
  const reset = (animate: boolean): void => {
    dialog.style.transition = animate ? 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)' : '';
    dialog.style.transform = '';
    if (scrim) scrim.style.opacity = '';
  };
  const begin = (e: PointerEvent, inBody: boolean): void => {
    if (!dialog.open || id !== null) return;
    // A part of the content marked as a handle (the order ticket's head) drags like the handle itself.
    if (inBody && (e.target as Element).closest('[data-sheet-drag]') && !(e.target as Element).closest('button, input, a')) inBody = false;
    if (inBody) {
      if (e.pointerType !== 'touch' || body.scrollTop > 0) return;
      if ((e.target as Element).closest('button, input, select, textarea, a, [role="slider"], .wpp-tk__levtrack, .wpp-tk__pad')) return;
    }
    id = e.pointerId;
    fromBody = inBody;
    startY = e.clientY;
    dy = 0;
    dragging = !inBody;
    trail = [[e.clientY, e.timeStamp]];
    if (!inBody) (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  head.style.touchAction = 'none';
  head.style.cursor = 'grab';
  head.addEventListener('pointerdown', (e) => begin(e, false));
  body.addEventListener('pointerdown', (e) => begin(e, true));
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    const d = e.clientY - startY;
    if (!dragging) {
      // From the content, only a clear pull downwards takes over (a scroll up or sideways is left alone).
      if (d < 8) {
        if (d < -4 || body.scrollTop > 0) id = null;
        return;
      }
      dragging = true;
    }
    dy = Math.max(0, d);
    trail.push([e.clientY, e.timeStamp]);
    if (trail.length > 5) trail.shift();
    dialog.style.transition = 'none';
    dialog.style.transform = `translate3d(0, ${dy}px, 0)`;
    if (scrim) scrim.style.opacity = String(Math.max(0.2, 1 - dy / 400));
    if (fromBody) e.preventDefault();
  };
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    id = null;
    if (!dragging) return;
    dragging = false;
    const first = trail[0];
    const last = trail[trail.length - 1];
    const speed = first && last && last[1] > first[1] ? (last[0] - first[0]) / (last[1] - first[1]) : 0;
    if (dragCloses(dy, speed)) {
      // Slides the rest of the way down, then closes.
      dialog.style.transition = 'transform 220ms ease-in';
      dialog.style.transform = 'translate3d(0, 100%, 0)';
      window.setTimeout(() => {
        closeSheet();
        reset(false);
      }, 200);
    } else reset(true);
  };
  for (const el of [head, body]) {
    el.addEventListener('pointermove', move, { passive: false });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  // A pull that started on the content is followed even when the finger leaves it.
  window.addEventListener('pointermove', (e) => fromBody && move(e), { passive: false });
  window.addEventListener('pointerup', (e) => fromBody && end(e));
}

/** Renames the open sheet (an order ticket switched from Long to Short, say). */
export function setInsightTitle(label: string): void {
  ensureSheet().title.textContent = label;
}

/** Opens one overview piece in the sheet. The element is moved there and put back in its place when the sheet closes. */
export function openInsight(item: Insight): void {
  closeSheet();
  const s = ensureSheet();
  const mark = document.createComment('insight');
  item.el.before(mark);
  s.body.replaceChildren(item.el);
  s.title.textContent = item.label;
  restore = () => {
    // If the overview was redrawn while the sheet was open, the old piece is simply dropped: the new one is already on the page.
    if (mark.isConnected) mark.replaceWith(item.el);
    else item.el.remove();
  };
  if (scrim) scrim.hidden = false;
  if (typeof s.dialog.show === 'function') s.dialog.show();
  else s.dialog.setAttribute('open', '');
  s.dialog.focus?.();
}

/** Keeps a chip row in each Markets card in step with the overview it holds. */
export function syncInsightChips(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('.wapp-mt__card').forEach((card) => {
    const items = insightsOf(card);
    const signature = items.map((i) => i.label).join('|');
    let row = card.querySelector<HTMLElement>(':scope > .wapp-ins');
    if (row?.dataset.sig === signature) return;
    if (items.length === 0) {
      row?.remove();
      return;
    }
    if (!row) {
      row = document.createElement('div');
      row.className = 'wapp-ins';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Market overview');
      const bar = card.querySelector(':scope > .wapp-mt__bar');
      if (bar) bar.after(row);
      else card.prepend(row);
    }
    row.dataset.sig = signature;
    row.replaceChildren(
      ...items.map((item, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wapp__chip wapp__chip--btn';
        b.textContent = item.label;
        // Looked up again on tap: the overview is redrawn as the market moves, so the element from this moment may be gone.
        b.addEventListener('click', () => {
          const now = insightsOf(card)[i];
          if (now) openInsight(now);
        });
        return b;
      }),
    );
  });
}

let watching = false;

/** Watches the page for the Markets overview (it is drawn and redrawn by walletSwings) and keeps its chips current. */
export function initInsights(): void {
  if (watching || typeof MutationObserver === 'undefined') return;
  watching = true;
  let queued = false;
  const run = (): void => {
    queued = false;
    syncInsightChips();
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  }).observe(document.body, { childList: true, subtree: true });
  run();
}
