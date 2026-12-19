import type { ChainId } from '../swings/core/types.js';
import { DEXSCREENER_CHAIN } from '../swings/charts/pool.js';
import { parseBars, sideFromMeta } from '../swings/charts/tvDatafeed.js';
import type { Position } from './walletTradesPnl';

/**
 * A picture of one trade's profit or loss, made to be shared with friends and on social media: Aretia's mark, the token, the result in
 * big type and the link to the app. Drawn on a canvas in the browser, so nothing about the wallet leaves the device until the user shares it.
 * The dollar amounts can be hidden, leaving only the percentage.
 */

export const SHARE_URL = 'https://aretiafinance.com';
const W = 1080;
const H = 1350;
const GREEN = '#30d158';
const RED = '#ff453a';

export interface ShareFigures {
  headline: string;
  pct: string;
  up: boolean | null;
  cells: [string, string][];
}

const usd = (n: number): string => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? a.toFixed(2) : a >= 0.0001 ? a.toPrecision(3) : a.toExponential(2);
  return `$${s}`;
};
const signed = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '');

/** The words on the card. With `showUsd` off, the profit in dollars and the amount invested are left out; prices stay. */
export function shareFigures(p: Position, showUsd: boolean): ShareFigures {
  const up = p.pnl == null || p.pnl === 0 ? null : p.pnl > 0;
  const pct = p.pnlPct != null ? `${signed(p.pnlPct)}${Math.abs(p.pnlPct).toFixed(2)}%` : '';
  const headline = showUsd && p.pnl != null ? `${signed(p.pnl)}${usd(p.pnl)}` : pct || '—';
  const entry: [string, string] = ['Avg. entry', p.avgEntry != null ? usd(p.avgEntry) : '—'];
  const now: [string, string] = ['Current', p.price != null ? usd(p.price) : '—'];
  const cells: [string, string][] = showUsd ? [['Invested', usd(p.cost)], entry, now] : [entry, now];
  return { headline, pct: showUsd ? pct : '', up, cells };
}

/** One point of the price line: time in seconds and the closing price in dollars. */
export interface PricePoint {
  t: number;
  c: number;
}

/** The candle size that shows the whole holding: from a little before the first buy until now, in about 60–200 points. */
export function cardResolution(firstBuySec: number | null, nowSec: number): { tf: 'minute' | 'hour' | 'day'; agg: number; limit: number } {
  const span = Math.max(3600, nowSec - (firstBuySec ?? nowSec - 7 * 86400)) * 1.15;
  if (span <= 6 * 3600) return { tf: 'minute', agg: 5, limit: Math.ceil(span / 300) + 4 };
  if (span <= 2 * 86400) return { tf: 'minute', agg: 15, limit: Math.ceil(span / 900) + 4 };
  if (span <= 10 * 86400) return { tf: 'hour', agg: 1, limit: Math.ceil(span / 3600) + 4 };
  if (span <= 60 * 86400) return { tf: 'hour', agg: 4, limit: Math.ceil(span / 14400) + 4 };
  return { tf: 'day', agg: 1, limit: Math.min(1000, Math.ceil(span / 86400) + 4) };
}

/** The token's price since a little before the first buy, from its busiest pool. Null when it cannot be read; the card is then drawn without it. */
export async function fetchCardSeries(p: Position, fetchImpl: typeof fetch = fetch, nowSec = Math.floor(Date.now() / 1000)): Promise<PricePoint[] | null> {
  try {
    const [chain, address] = p.mint.includes(':') ? (p.mint.split(':') as [ChainId, string]) : (['solana', p.mint] as [ChainId, string]);
    const dx = DEXSCREENER_CHAIN[chain];
    if (!dx || address === 'native') return null;
    const r = await fetchImpl(`/api/swings-market?src=pairs&chain=${dx}&addresses=${encodeURIComponent(address)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const pairs = ((await r.json()) as { pairAddress?: string; baseToken?: { address?: string }; liquidity?: { usd?: number } }[] | null) ?? [];
    const best = pairs.filter((x) => x.pairAddress).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
    if (!best?.pairAddress) return null;
    const res = cardResolution(p.buys[0] ?? null, nowSec);
    let side: 'base' | 'quote' = (best.baseToken?.address ?? '').toLowerCase() === address.toLowerCase() ? 'base' : 'quote';
    for (let tries = 0; tries < 2; tries++) {
      const q = new URLSearchParams({ chain, pool: best.pairAddress, tf: res.tf, agg: String(res.agg), before: String(nowSec), limit: String(res.limit), token: side, currency: 'usd' });
      let o = await fetchImpl(`/api/swings-ohlcv?${q}`, { headers: { accept: 'application/json' } });
      // A busy price service often answers a moment later.
      if (!o.ok && o.status >= 500) {
        await new Promise((done) => setTimeout(done, 1500));
        o = await fetchImpl(`/api/swings-ohlcv?${q}`, { headers: { accept: 'application/json' } });
      }
      if (!o.ok) return null;
      const body: unknown = await o.json();
      const want = sideFromMeta(body, address, side);
      if (want !== side && tries === 0) {
        side = want;
        continue;
      }
      const pts = parseBars(body).map((b) => ({ t: Math.floor(b.time / 1000), c: b.close })).filter((x) => x.c > 0);
      return pts.length >= 2 ? pts : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** A logo's address for the card: the site's own pictures as they are, any other https picture through /api/card-icon. */
export function cardIconSrc(src: string): string {
  return /^https:\/\//i.test(src) && !src.startsWith(location.origin) ? `/api/card-icon?u=${encodeURIComponent(src)}` : src;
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

const FONT = '-apple-system, "SF Pro Display", "Inter", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
function font(c: CanvasRenderingContext2D, size: number, weight = 600, track = 0): void {
  c.font = `${weight} ${size}px ${FONT}`;
  // Large type is set slightly tight, small labels slightly open, as in Apple's display and caption styles.
  (c as unknown as { letterSpacing: string }).letterSpacing = `${track}px`;
}

function fit(c: CanvasRenderingContext2D, text: string, max: number, size: number, weight = 600, track = 0): void {
  let s = size;
  do font(c, s, weight, track * (s / size));
  while (c.measureText(text).width > max && (s -= 4) > 20);
}

/** The price line: a smooth stroke with a soft fill below, the average entry as a dashed rule, and a dot at each buy. */
/** Averages the line into at most `n` points, so a busy hourly history reads as one calm curve. */
export function smooth(pts: readonly PricePoint[], n = 90): PricePoint[] {
  if (pts.length <= n) return [...pts];
  const out: PricePoint[] = [];
  const step = pts.length / n;
  for (let i = 0; i < n; i++) {
    const part = pts.slice(Math.floor(i * step), Math.max(Math.floor((i + 1) * step), Math.floor(i * step) + 1));
    out.push({ t: part[part.length - 1].t, c: part.reduce((a, q) => a + q.c, 0) / part.length });
  }
  // The last point stays the true latest price.
  out[out.length - 1] = pts[pts.length - 1];
  return out;
}

function drawSeries(c: CanvasRenderingContext2D, raw: PricePoint[], p: Position, x: number, y: number, w: number, h: number, tone: string): void {
  const pts = smooth(raw);
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const vals = pts.map((q) => q.c);
  if (p.avgEntry != null) vals.push(p.avgEntry);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const padV = (hi - lo || hi * 0.05 || 1) * 0.12;
  lo -= padV;
  hi += padV;
  const X = (t: number): number => x + ((t - t0) / Math.max(1, t1 - t0)) * w;
  const Y = (v: number): number => y + h - ((v - lo) / (hi - lo)) * h;
  const path = new Path2D();
  pts.forEach((q, i) => {
    const px = X(q.t);
    const py = Y(q.c);
    if (i === 0) path.moveTo(px, py);
    else {
      const prev = pts[i - 1];
      const mx = (X(prev.t) + px) / 2;
      path.bezierCurveTo(mx, Y(prev.c), mx, py, px, py);
    }
  });
  const fill = new Path2D(path);
  fill.lineTo(X(t1), y + h);
  fill.lineTo(X(t0), y + h);
  fill.closePath();
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, `${tone}38`);
  g.addColorStop(1, `${tone}00`);
  c.fillStyle = g;
  c.fill(fill);
  c.strokeStyle = tone;
  c.lineWidth = 4;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.stroke(path);
  if (p.avgEntry != null) {
    const ey = Y(p.avgEntry);
    c.save();
    c.setLineDash([2, 10]);
    c.strokeStyle = 'rgba(255,255,255,0.45)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x, ey);
    c.lineTo(x + w, ey);
    c.stroke();
    c.restore();
    const label = `Avg. entry ${usd(p.avgEntry)}`;
    font(c, 24, 600, 0.2);
    const lw = c.measureText(label).width + 28;
    const ly = Math.min(Math.max(ey, y + 20), y + h - 20);
    roundRect(c, x + w - lw, ly - 20, lw, 40, 20);
    c.fillStyle = 'rgba(40,40,46,0.92)';
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, x + w - lw / 2, ly + 1);
  }
  // Buys inside the window: a dot on the line where each one happened.
  for (const b of p.buys) {
    if (b < t0 || b > t1) continue;
    let i = pts.findIndex((q) => q.t >= b);
    if (i < 0) i = pts.length - 1;
    const bx = X(b);
    const by = Y(pts[i].c);
    c.beginPath();
    c.arc(bx, by, 13, 0, Math.PI * 2);
    c.fillStyle = '#0a0a0c';
    c.fill();
    c.beginPath();
    c.arc(bx, by, 9, 0, Math.PI * 2);
    c.fillStyle = '#30d158';
    c.fill();
  }
  // Now: a ring at the line's end.
  const ex = X(t1);
  const eyy = Y(pts[pts.length - 1].c);
  c.beginPath();
  c.arc(ex, eyy, 16, 0, Math.PI * 2);
  c.fillStyle = `${tone}40`;
  c.fill();
  c.beginPath();
  c.arc(ex, eyy, 8, 0, Math.PI * 2);
  c.fillStyle = tone;
  c.fill();
}

export async function drawShareCard(p: Position, showUsd: boolean, series: PricePoint[] | null = null): Promise<HTMLCanvasElement> {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const f = shareFigures(p, showUsd);
  const tone = f.up == null ? '#f5f5f7' : f.up ? GREEN : RED;
  const M = 84;

  // Ground: near black, a soft indigo light from the top and a faint glow of the result's colour.
  c.fillStyle = '#0a0a0c';
  c.fillRect(0, 0, W, H);
  let g = c.createRadialGradient(W * 0.2, -260, 40, W * 0.2, -260, 1100);
  g.addColorStop(0, 'rgba(94,92,230,0.42)');
  g.addColorStop(1, 'rgba(94,92,230,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(W * 0.9, 760, 20, W * 0.9, 760, 700);
  g.addColorStop(0, `${tone === '#f5f5f7' ? '#ffffff' : tone}1f`);
  g.addColorStop(1, `${tone === '#f5f5f7' ? '#ffffff' : tone}00`);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle';

  // Header.
  const logo = await loadImage('/assets/logo-mark.png');
  if (logo) c.drawImage(logo, M, 78, 52, 52);
  c.fillStyle = '#f5f5f7';
  font(c, 32, 600, -0.3);
  c.textAlign = 'left';
  c.fillText('Aretia Finance', logo ? M + 68 : M, 105);
  c.fillStyle = 'rgba(235,235,245,0.5)';
  font(c, 26, 500, 0.2);
  c.textAlign = 'right';
  c.fillText(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), W - M, 105);

  // Token.
  // Through Aretia's own address: a logo from another host would stop the picture being saved. The direct address is the fallback.
  const icon = p.icon ? ((await loadImage(cardIconSrc(p.icon))) ?? (await loadImage(p.icon))) : null;
  const iy = 232;
  c.save();
  c.beginPath();
  c.arc(M + 40, iy, 40, 0, Math.PI * 2);
  c.fillStyle = '#2c2c2e';
  c.fill();
  c.clip();
  if (icon) c.drawImage(icon, M, iy - 40, 80, 80);
  else {
    c.fillStyle = '#f5f5f7';
    font(c, 36, 700);
    c.textAlign = 'center';
    c.fillText(p.symbol.charAt(0).toUpperCase(), M + 40, iy + 2);
  }
  c.restore();
  c.textAlign = 'left';
  c.fillStyle = '#f5f5f7';
  fit(c, p.symbol, 520, 44, 600, -0.6);
  c.fillText(p.symbol, M + 104, iy - 16);
  c.fillStyle = 'rgba(235,235,245,0.55)';
  fit(c, p.name && p.name !== p.symbol ? p.name : p.open ? 'Holding' : 'Closed', 520, 28, 500);
  c.fillText(p.name && p.name !== p.symbol ? p.name : p.open ? 'Holding' : 'Closed', M + 104, iy + 26);
  const pill = p.open ? 'Open' : 'Closed';
  font(c, 24, 600, 0.4);
  const pw = c.measureText(pill).width + 40;
  roundRect(c, W - M - pw, iy - 24, pw, 48, 24);
  c.fillStyle = p.open ? 'rgba(94,92,230,0.22)' : 'rgba(235,235,245,0.1)';
  c.fill();
  c.fillStyle = p.open ? '#a5a3ff' : 'rgba(235,235,245,0.7)';
  c.textAlign = 'center';
  c.fillText(pill, W - M - pw / 2, iy + 1);

  // Result.
  c.textAlign = 'left';
  c.fillStyle = 'rgba(235,235,245,0.55)';
  font(c, 26, 500, 0.3);
  c.fillText(showUsd ? 'Profit / loss' : 'Return', M, 352);
  c.fillStyle = tone;
  fit(c, f.headline, W - M * 2, 136, 700, -4);
  c.fillText(f.headline, M - 4, 440);
  if (f.pct) {
    font(c, 32, 600, -0.2);
    const tw = c.measureText(f.pct).width + 36;
    roundRect(c, M, 510, tw, 54, 27);
    c.fillStyle = `${tone === '#f5f5f7' ? '#ffffff' : tone}24`;
    c.fill();
    c.fillStyle = tone;
    c.fillText(f.pct, M + 18, 538);
  }

  // Chart, or a calm empty band when the price history could not be read.
  const cy = 610;
  const ch = 330;
  if (series && series.length >= 2) drawSeries(c, series, p, M, cy, W - M * 2, ch, tone);
  else {
    c.strokeStyle = 'rgba(235,235,245,0.08)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(M, cy + ch / 2);
    c.lineTo(W - M, cy + ch / 2);
    c.stroke();
  }

  // Figures: hairline above, columns split by hairlines.
  const top = 1000;
  c.fillStyle = 'rgba(235,235,245,0.1)';
  c.fillRect(M, top, W - M * 2, 2);
  const cw = (W - M * 2) / f.cells.length;
  f.cells.forEach(([k, v], i) => {
    const x = M + cw * i;
    c.textAlign = 'left';
    c.fillStyle = 'rgba(235,235,245,0.5)';
    font(c, 24, 500, 0.6);
    c.fillText(k.toUpperCase(), x + (i ? 28 : 0), top + 54);
    c.fillStyle = '#f5f5f7';
    fit(c, v, cw - 40, 44, 600, -0.6);
    c.fillText(v, x + (i ? 28 : 0), top + 108);
    if (i > 0) {
      c.fillStyle = 'rgba(235,235,245,0.1)';
      c.fillRect(x, top + 30, 2, 100);
    }
  });

  // Footer: quiet, with the brand colour as an accent.
  const fy = H - 120;
  roundRect(c, M, fy - 44, W - M * 2, 88, 44);
  c.fillStyle = 'rgba(94,92,230,0.16)';
  c.fill();
  c.textAlign = 'left';
  c.fillStyle = '#f5f5f7';
  font(c, 28, 600, -0.2);
  c.fillText('Create. Launch. Trade. Earn', M + 36, fy + 1);
  c.textAlign = 'right';
  c.fillStyle = '#a5a3ff';
  font(c, 28, 600, -0.2);
  c.fillText(SHARE_URL.replace('https://', ''), W - M - 36, fy + 1);
  return cv;
}

const toBlob = (cv: HTMLCanvasElement): Promise<Blob | null> => new Promise((r) => cv.toBlob(r, 'image/png'));

/** Opens the share sheet for one position: the picture, a switch for the dollar amounts, and Share / Copy image / Save. */
export function openShareCard(p: Position): void {
  let series: Promise<PricePoint[] | null> | undefined;
  openShareSheet({ title: 'Share your trade', name: p.symbol, text: `My ${p.symbol} trade on Aretia Finance`, alt: `${p.symbol} trade result`, toggle: 'Show dollar amounts', render: async (on) => drawShareCard(p, on, await (series ??= fetchCardSeries(p))) });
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

/**
 * Branded picture of a chart, set the way Apple sets a product shot: true black, one quiet light, generous space, a clear type
 * hierarchy (caption, large title, secondary line), the chart on a slightly raised surface with a hairline edge, and a footer
 * separated by a hairline. Indigo appears once, as the light and the small mark beside the address. Drawn at twice the size.
 */
/** The price and its 24-hour change as the page shows them, for the chart card. */
export interface ChartCardQuote {
  price: string;
  change: string | null;
  /** true up, false down, null flat or unknown. */
  up: boolean | null;
}

/** Reads a change such as "+3.21%" or "-0.35%" into its direction. Pure. */
export function changeDirection(change: string | null): boolean | null {
  const n = change === null ? NaN : Number.parseFloat(change.replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(n) && n !== 0 ? n > 0 : null;
}

export async function drawChartCard(chart: HTMLCanvasElement, label: string, quote: ChartCardQuote | null = null): Promise<HTMLCanvasElement> {
  const S = 2;
  const W2 = 1200;
  const M = 72;
  const panelW = W2 - M * 2;
  const chartH = Math.round((panelW * chart.height) / Math.max(1, chart.width));
  const top = 236;
  const footTop = top + chartH + 56;
  const H2 = footTop + 112;
  const cv = document.createElement('canvas');
  cv.width = W2 * S;
  cv.height = H2 * S;
  const c = cv.getContext('2d')!;
  c.scale(S, S);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';

  // Ground: true black, one soft indigo light above the title.
  c.fillStyle = '#000';
  c.fillRect(0, 0, W2, H2);
  const g = c.createRadialGradient(W2 * 0.3, -180, 20, W2 * 0.3, -180, 760);
  g.addColorStop(0, 'rgba(94,92,230,0.28)');
  g.addColorStop(1, 'rgba(94,92,230,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W2, H2);

  // Caption: the mark and the name, small; the time on the right in the same caption style.
  c.textBaseline = 'middle';
  const logo = await loadImage('/assets/logo-mark.png');
  if (logo) c.drawImage(logo, M, 62, 30, 30);
  c.textAlign = 'left';
  c.fillStyle = 'rgba(235,235,245,0.6)';
  font(c, 20, 600, 0.3);
  c.fillText('Aretia Finance', logo ? M + 42 : M, 78);
  c.textAlign = 'right';
  font(c, 20, 500, 0.3);
  c.fillText(new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), W2 - M, 78);

  // Title: the pair, large and tight; a secondary line under it.
  c.textAlign = 'left';
  c.fillStyle = '#f5f5f7';
  fit(c, label, quote ? panelW - 440 : panelW, 64, 700, -1.6);
  c.fillText(label, M - 2, 150);
  c.fillStyle = 'rgba(235,235,245,0.6)';
  font(c, 24, 500, 0);
  c.fillText('Live chart', M, 196);

  // The price, large and right-aligned with the title; the 24-hour change under it in green or red, as Apple's Stocks shows it.
  if (quote) {
    c.textAlign = 'right';
    c.fillStyle = '#f5f5f7';
    fit(c, quote.price, 420, 56, 700, -1.2);
    c.fillText(quote.price, W2 - M, 150);
    if (quote.change) {
      const tone = quote.up === null ? 'rgba(235,235,245,0.6)' : quote.up ? '#30d158' : '#ff453a';
      const text = `${quote.change}  24h`;
      font(c, 22, 600, 0.2);
      const pw = c.measureText(text).width + 32;
      roundRect(c, W2 - M - pw, 178, pw, 38, 19);
      c.fillStyle = quote.up === null ? 'rgba(255,255,255,0.08)' : quote.up ? 'rgba(48,209,88,0.16)' : 'rgba(255,69,58,0.16)';
      c.fill();
      c.fillStyle = tone;
      c.textAlign = 'center';
      c.fillText(text, W2 - M - pw / 2, 198);
    }
    c.textAlign = 'left';
  }

  // The chart on a raised surface with a hairline edge.
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = 40;
  c.shadowOffsetY = 16;
  roundRect(c, M, top, panelW, chartH, 28);
  c.fillStyle = '#0b0b0d';
  c.fill();
  c.restore();
  c.save();
  roundRect(c, M, top, panelW, chartH, 28);
  c.clip();
  c.drawImage(chart, M, top, panelW, chartH);
  c.restore();
  roundRect(c, M + 0.5, top + 0.5, panelW - 1, chartH - 1, 28);
  c.strokeStyle = 'rgba(255,255,255,0.1)';
  c.lineWidth = 1;
  c.stroke();

  // Footer: a hairline, the line on the left, the address with a small indigo mark on the right.
  c.fillStyle = 'rgba(255,255,255,0.1)';
  c.fillRect(M, footTop, panelW, 1);
  const fy = footTop + 56;
  c.textAlign = 'left';
  c.fillStyle = '#f5f5f7';
  font(c, 26, 600, -0.3);
  c.fillText('Create. Launch. Trade. Earn.', M, fy);
  const host = SHARE_URL.replace('https://', '');
  c.textAlign = 'right';
  c.fillStyle = 'rgba(235,235,245,0.6)';
  font(c, 22, 500, 0.2);
  c.fillText(host, W2 - M, fy);
  const hw = c.measureText(host).width;
  c.beginPath();
  c.arc(W2 - M - hw - 16, fy, 5, 0, Math.PI * 2);
  c.fillStyle = '#5e5ce6';
  c.fill();
  c.textAlign = 'left';
  return cv;
}
