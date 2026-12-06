import type { Position } from './walletTradesPnl';

/**
 * A picture of one trade's profit or loss, made to be shared with friends and on social media: Aretia's mark, the token, the result in
 * big type and the link to the app. Drawn on a canvas in the browser, so nothing about the wallet leaves the device until the user shares it.
 * The dollar amounts can be hidden, leaving only the percentage.
 */

export const SHARE_URL = 'https://aretiafinance.com';
const W = 1080;
const H = 1350;
const INDIGO = '#4f46e5';
const GREEN = '#22c55e';
const RED = '#ef4444';

export interface ShareFigures {
  headline: string;
  pct: string;
  up: boolean | null;
  cells: [string, string][];
}

const usd = (n: number): string => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? a.toFixed(2) : a.toPrecision(3);
  return `$${s}`;
};
const signed = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '');

/** The words on the card. With `showUsd` off, only the percentage and the status are shown. */
export function shareFigures(p: Position, showUsd: boolean): ShareFigures {
  const up = p.pnl == null || p.pnl === 0 ? null : p.pnl > 0;
  const pct = p.pnlPct != null ? `${signed(p.pnlPct)}${Math.abs(p.pnlPct).toFixed(2)}%` : '';
  const headline = showUsd && p.pnl != null ? `${signed(p.pnl)}${usd(p.pnl)}` : pct || '—';
  const cells: [string, string][] = showUsd
    ? [
        ['Invested', usd(p.cost)],
        p.open ? ['Value now', p.valueNow != null ? usd(p.valueNow) : '—'] : ['Sold for', usd(p.sold)],
        ['Price now', p.price != null ? usd(p.price) : '—'],
      ]
    : [['Status', p.open ? 'Holding' : 'Closed']];
  return { headline, pct: showUsd ? pct : '', up, cells };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function fit(c: CanvasRenderingContext2D, text: string, max: number, size: number, weight = 700): void {
  let s = size;
  do c.font = `${weight} ${s}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  while (c.measureText(text).width > max && (s -= 4) > 20);
}

export async function drawShareCard(p: Position, showUsd: boolean): Promise<HTMLCanvasElement> {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const f = shareFigures(p, showUsd);
  const tone = f.up == null ? '#e5e7eb' : f.up ? GREEN : RED;

  // Background: dark with an indigo glow, and a glow of the result's colour behind the number.
  c.fillStyle = '#0b0b14';
  c.fillRect(0, 0, W, H);
  let g = c.createRadialGradient(W / 2, -100, 50, W / 2, -100, 900);
  g.addColorStop(0, 'rgba(79,70,229,0.55)');
  g.addColorStop(1, 'rgba(79,70,229,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W / 2, 640, 20, W / 2, 640, 520);
  g.addColorStop(0, f.up == null ? 'rgba(255,255,255,0.06)' : f.up ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.22)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);

  // Header: Aretia's mark and name, and the date.
  const logo = await loadImage('/assets/logo-mark.png');
  if (logo) c.drawImage(logo, 80, 80, 72, 72);
  c.fillStyle = '#fff';
  c.font = '700 44px system-ui, -apple-system, "Segoe UI", sans-serif';
  c.textBaseline = 'middle';
  c.fillText('Aretia Finance', logo ? 172 : 80, 118);
  c.fillStyle = 'rgba(255,255,255,0.55)';
  c.font = '500 32px system-ui, -apple-system, "Segoe UI", sans-serif';
  c.textAlign = 'right';
  c.fillText(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), W - 80, 118);

  // The token.
  c.textAlign = 'center';
  const icon = p.icon ? await loadImage(p.icon) : null;
  const cy = 330;
  c.save();
  c.beginPath();
  c.arc(W / 2, cy, 80, 0, Math.PI * 2);
  c.fillStyle = '#1f1f2e';
  c.fill();
  c.clip();
  if (icon) c.drawImage(icon, W / 2 - 80, cy - 80, 160, 160);
  else {
    c.fillStyle = '#fff';
    c.font = '800 80px system-ui, sans-serif';
    c.fillText(p.symbol.charAt(0).toUpperCase(), W / 2, cy + 4);
  }
  c.restore();
  c.fillStyle = '#fff';
  fit(c, p.symbol, W - 200, 64);
  c.fillText(p.symbol, W / 2, 470);
  // Status pill.
  const pill = p.open ? 'Open' : 'Closed';
  c.font = '600 30px system-ui, sans-serif';
  const pw = c.measureText(pill).width + 48;
  roundRect(c, W / 2 - pw / 2, 515, pw, 52, 26);
  c.fillStyle = 'rgba(79,70,229,0.28)';
  c.fill();
  c.fillStyle = '#a5b4fc';
  c.fillText(pill, W / 2, 542);

  // The result.
  c.fillStyle = tone;
  fit(c, f.headline, W - 160, 168, 800);
  c.fillText(f.headline, W / 2, 690);
  if (f.pct) {
    c.font = '700 56px system-ui, sans-serif';
    c.fillText(f.pct, W / 2, 800);
  }

  // Figures.
  const top = 900;
  const boxH = 170;
  roundRect(c, 80, top, W - 160, boxH, 32);
  c.fillStyle = 'rgba(255,255,255,0.06)';
  c.fill();
  const cw = (W - 160) / f.cells.length;
  f.cells.forEach(([k, v], i) => {
    const x = 80 + cw * i + cw / 2;
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.font = '500 30px system-ui, sans-serif';
    c.fillText(k, x, top + 55);
    c.fillStyle = '#fff';
    fit(c, v, cw - 30, 46);
    c.fillText(v, x, top + 115);
    if (i > 0) {
      c.fillStyle = 'rgba(255,255,255,0.1)';
      c.fillRect(80 + cw * i, top + 30, 2, boxH - 60);
    }
  });

  // Footer band in the brand colour.
  roundRect(c, 0, H - 190, W, 190, 0);
  c.fillStyle = INDIGO;
  c.fill();
  c.textAlign = 'left';
  c.fillStyle = '#fff';
  c.font = '800 48px system-ui, sans-serif';
  c.fillText('Create. Launch. Trade. Earn', 80, H - 118);
  c.fillStyle = 'rgba(255,255,255,0.8)';
  c.font = '500 34px system-ui, sans-serif';
  c.fillText(`Trade with me on ${SHARE_URL.replace('https://', '')}`, 80, H - 62);
  return cv;
}

const toBlob = (cv: HTMLCanvasElement): Promise<Blob | null> => new Promise((r) => cv.toBlob(r, 'image/png'));

/** Opens the share sheet for one position: the picture, a switch for the dollar amounts, and Share / Copy image / Save. */
export function openShareCard(p: Position): void {
  openShareSheet({ title: 'Share your trade', name: p.symbol, text: `My ${p.symbol} trade on Aretia Finance`, alt: `${p.symbol} trade result`, toggle: 'Show dollar amounts', render: (on) => drawShareCard(p, on) });
}

export interface ShareSheet {
  title: string;
  /** Used in the file name. */
  name: string;
  text: string;
  alt: string;
  /** A switch under the picture (on at first); the picture is drawn again when it changes. */
  toggle?: string;
  render: (toggleOn: boolean) => Promise<HTMLCanvasElement>;
}

/** The picture, an optional switch, and Share / Copy image / Save. */
export function openShareSheet(o: ShareSheet): void {
  const dlg = document.createElement('dialog');
  dlg.className = 'wapp-share';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'wapp-share__x';
  close.setAttribute('aria-label', 'Close');
  close.textContent = '×';
  close.addEventListener('click', () => dlg.close());
  const title = document.createElement('h2');
  title.textContent = o.title;
  const frame = document.createElement('div');
  frame.className = 'wapp-share__img';
  const toggle = document.createElement('label');
  toggle.className = 'wapp-share__toggle';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = true;
  toggle.append(box, document.createTextNode(` ${o.toggle ?? ''}`));
  if (!o.toggle) toggle.hidden = true;
  const note = document.createElement('p');
  note.className = 'wapp-sub wapp-share__note';
  const row = document.createElement('div');
  row.className = 'wapp-share__acts';
  const fileName = `aretia-${o.name.replace(/[^\w-]/g, '') || 'trade'}.png`;
  const text = o.text;
  let blob: Blob | null = null;

  const act = (label: string, svg: string, run: () => Promise<void>): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wapp-share__act';
    b.innerHTML = `<span aria-hidden="true">${svg}</span>`;
    b.append(document.createTextNode(label));
    b.addEventListener('click', () => {
      note.textContent = '';
      void run().catch((e: unknown) => {
        if ((e as { name?: string })?.name !== 'AbortError') note.textContent = 'That did not work on this device. Try Save instead.';
      });
    });
    return b;
  };
  const save = async (): Promise<void> => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    note.textContent = 'Saved.';
  };
  const ico = (d: string): string => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  row.append(
    act('Share', ico('<path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'), async () => {
      if (!blob) return;
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text: `${text} ${SHARE_URL}` });
      else if (navigator.share) await navigator.share({ text, url: SHARE_URL });
      else await save();
    }),
    act('Copy image', ico('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'), async () => {
      if (!blob) return;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      note.textContent = 'Image copied.';
    }),
    act('Save', ico('<path d="M12 3v13M7 11l5 5 5-5"/><path d="M5 21h14"/>'), save),
  );

  const draw = async (): Promise<void> => {
    const cv = await o.render(box.checked);
    blob = await toBlob(cv);
    const img = document.createElement('img');
    img.alt = o.alt;
    if (blob) img.src = URL.createObjectURL(blob);
    frame.replaceChildren(img);
  };
  box.addEventListener('change', () => void draw());
  dlg.append(close, title, frame, toggle, row, note);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  void draw();
}

/** Branded picture of a chart: the chart the reader is looking at, framed with the token and Aretia Finance's name and link. */
export async function drawChartCard(chart: HTMLCanvasElement, label: string): Promise<HTMLCanvasElement> {
  const cv = document.createElement('canvas');
  const pad = 60;
  const width = 1200;
  const chartH = Math.round(((width - pad * 2) * chart.height) / Math.max(1, chart.width));
  cv.width = width;
  cv.height = 170 + chartH + 40 + 150;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#0b0b14';
  c.fillRect(0, 0, cv.width, cv.height);
  const g = c.createRadialGradient(width / 2, -120, 40, width / 2, -120, 900);
  g.addColorStop(0, 'rgba(79,70,229,0.5)');
  g.addColorStop(1, 'rgba(79,70,229,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, cv.width, cv.height);
  const logo = await loadImage('/assets/logo-mark.png');
  if (logo) c.drawImage(logo, pad, 50, 64, 64);
  c.textBaseline = 'middle';
  c.fillStyle = '#fff';
  c.font = '700 40px system-ui, -apple-system, "Segoe UI", sans-serif';
  c.fillText('Aretia Finance', logo ? pad + 84 : pad, 82);
  c.textAlign = 'right';
  fit(c, label, 520, 44);
  c.fillText(label, width - pad, 70);
  c.fillStyle = 'rgba(255,255,255,0.55)';
  c.font = '500 26px system-ui, sans-serif';
  c.fillText(new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }), width - pad, 118);
  c.textAlign = 'left';
  c.save();
  roundRect(c, pad, 170, width - pad * 2, chartH, 24);
  c.clip();
  c.drawImage(chart, pad, 170, width - pad * 2, chartH);
  c.restore();
  const fy = cv.height - 150;
  c.fillStyle = INDIGO;
  c.fillRect(0, fy, width, 150);
  c.fillStyle = '#fff';
  c.font = '800 44px system-ui, sans-serif';
  c.fillText('Create. Launch. Trade. Earn', pad, fy + 55);
  c.fillStyle = 'rgba(255,255,255,0.8)';
  c.font = '500 30px system-ui, sans-serif';
  c.fillText(`Trade it on ${SHARE_URL.replace('https://', '')}`, pad, fy + 105);
  return cv;
}
