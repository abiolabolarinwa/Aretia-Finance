/**
 * Attention-grabbing pop-ups (owner 2026-12-16), each with an off switch in Settings:
 * - Perps liquidation warnings: a loud alarm and a pop-up when a position's price is within 1% of its liquidation price, and again within
 *   0.5%, with buttons that open Add / Reduce or Close position. Read every few seconds while Aretia is open, prices live from Hyperliquid.
 * - Trending tokens: at most one card every few minutes for a token rising sharply on Aretia's own index; tap to open it. No favourite needed.
 * Both run only while the page is open and on screen; nothing is sent from a server when the app is closed.
 */
import { liqWarnings, type LiqWarnState, type LiqWarning } from '../swings/perps/liqWarn.js';
import { pickTrend, type TrendState } from '../swings/alerts/trendPop.js';
import type { HlAccountClient, HlStream, PerpPosition } from '../swings/perps/hyperliquid.js';
import { fetchIndexPage } from '../swings/market/pagedList.js';
import { notify, SHOW_MARKET_EVENT } from './walletNotifications.js';
import { hasShade, LIQ_ACTION_EVENT, liqWatch, serverAlertsHere, toShade } from './walletShade.js';

export const LIQ_POP_KEY = 'aretia-pop-liquidation';
export const TREND_POP_KEY = 'aretia-pop-trending';
/** How often the account (positions, liquidation prices) is read while the app is open. Prices in between come live. */
export const LIQ_ACCOUNT_MS = 5_000;
export const TREND_POLL_MS = 2 * 60_000;

/** On unless switched off in Settings. */
export function popOn(key: string): boolean {
  try {
    return localStorage.getItem(key) !== '0';
  } catch {
    return true;
  }
}
export function setPopOn(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // storage blocked: the switch cannot be kept
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

let audio: AudioContext | null = null;
function ctx(): AudioContext | null {
  if (audio) return audio;
  const W = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const C = W.AudioContext ?? W.webkitAudioContext;
  try {
    audio = C ? new C() : null;
  } catch {
    audio = null;
  }
  return audio;
}
if (typeof window !== 'undefined') {
  const unlock = (): void => void ctx()?.resume().catch(() => undefined);
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/** A loud two-tone alarm, about two seconds (three bursts; four at the 0.5% level), and a vibration on phones. */
export function playAlarm(level: 1 | 2): void {
  try {
    navigator.vibrate?.(level === 2 ? [400, 150, 400, 150, 400] : [300, 150, 300]);
  } catch {
    // no vibration
  }
  const c = ctx();
  if (!c) return;
  void c.resume().catch(() => undefined);
  if (c.state !== 'running' && c.state !== 'suspended') return;
  const bursts = level === 2 ? 4 : 3;
  const t0 = c.currentTime + 0.03;
  const gain = c.createGain();
  gain.gain.value = 0.0001;
  gain.connect(c.destination);
  const osc = c.createOscillator();
  osc.type = 'square';
  osc.connect(gain);
  for (let i = 0; i < bursts; i++) {
    const t = t0 + i * 0.5;
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.setValueAtTime(1320, t + 0.2);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    gain.gain.setValueAtTime(0.5, t + 0.38);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
  }
  osc.start(t0);
  osc.stop(t0 + bursts * 0.5);
}

function stack(): HTMLElement {
  let s = document.querySelector<HTMLElement>('.wpop-stack');
  if (!s) {
    s = el('div', 'wpop-stack');
    s.setAttribute('aria-live', 'assertive');
    document.body.append(s);
  }
  return s;
}

interface PopButton {
  label: string;
  primary?: boolean;
  run: () => void;
}

/** Shows one pop-up card; it stays until dismissed when `sticky`, else leaves after `ms`. Returns a close function. */
export function showPop(o: { tone: 'danger' | 'up'; title: string; detail: string; icon?: string | null; buttons?: PopButton[]; sticky?: boolean; ms?: number; onTap?: () => void }): () => void {
  // In the app the same alert is already in the phone's own notifications (Aretia logo), which also show over the app: that is the
  // only one the owner wants (2026-12-21, again 2026-12-23), so no second card inside the app.
  if (hasShade()) return () => undefined;
  const card = el('div', `wpop wpop--${o.tone}`);
  card.setAttribute('role', o.tone === 'danger' ? 'alertdialog' : 'status');
  if (o.icon) {
    const img = el('img', 'wpop__img');
    img.alt = '';
    img.width = 36;
    img.height = 36;
    img.referrerPolicy = 'no-referrer';
    img.src = o.icon;
    img.addEventListener('error', () => img.remove(), { once: true });
    card.append(img);
  } else if (o.tone === 'danger') card.append(el('span', 'wpop__badge', '!'));
  const text = el('div', 'wpop__text');
  text.append(el('strong', '', o.title), el('span', '', o.detail));
  card.append(text);
  const x = el('button', 'wpop__x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', 'Dismiss');
  card.append(x);
  let gone = false;
  const close = (): void => {
    if (gone) return;
    gone = true;
    card.classList.add('is-out');
    setTimeout(() => card.remove(), 250);
  };
  x.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  if (o.buttons?.length) {
    const row = el('div', 'wpop__btns');
    for (const b of o.buttons) {
      const btn = el('button', `wpop__btn${b.primary ? ' is-primary' : ''}`, b.label);
      btn.type = 'button';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        close();
        b.run();
      });
      row.append(btn);
    }
    text.append(row);
  }
  if (o.onTap) {
    card.classList.add('is-link');
    card.addEventListener('click', () => {
      close();
      o.onTap!();
    });
  }
  // Swipe sideways (or up) to dismiss; a short move is still a tap.
  let sx = 0;
  let sy = 0;
  let dragging = false;
  let moved = false;
  card.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    sx = e.clientX;
    sy = e.clientY;
    dragging = true;
    moved = false;
    card.setPointerCapture(e.pointerId);
    card.style.transition = 'none';
  });
  card.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - sx;
    const dy = Math.min(0, e.clientY - sy);
    if (Math.abs(dx) > 6 || dy < -6) moved = true;
    card.style.transform = `translate(${dx}px, ${dy}px)`;
    card.style.opacity = String(Math.max(0.2, 1 - Math.max(Math.abs(dx), -dy) / 200));
  });
  const end = (e: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    card.style.transition = 'transform 0.2s, opacity 0.2s';
    if (Math.abs(dx) > 80 || dy < -50) {
      card.style.transform = Math.abs(dx) > 80 ? `translateX(${dx > 0 ? 120 : -120}%)` : 'translateY(-150%)';
      card.style.opacity = '0';
      gone = true;
      setTimeout(() => card.remove(), 200);
    } else {
      card.style.transform = '';
      card.style.opacity = '';
    }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
  // A swipe is not a tap.
  card.addEventListener('click', (e) => {
    if (moved) {
      e.stopImmediatePropagation();
      moved = false;
    }
  }, true);
  stack().prepend(card);
  if (!o.sticky) setTimeout(close, o.ms ?? 9_000);
  return close;
}

/** Opens a market on the Perps page and presses one of the position's buttons (Add / Reduce or Close position). */
function openPositionAction(coin: string, act: 'adjust' | 'close'): void {
  location.hash = `#/perps/${encodeURIComponent(coin)}`;
  let tries = 0;
  const press = (): void => {
    const b = document.querySelector<HTMLButtonElement>(`[data-pos-act="${act}"][data-coin="${CSS.escape(coin)}"]`);
    if (b) {
      b.scrollIntoView({ block: 'center', behavior: 'smooth' });
      b.click();
    } else if (++tries < 20) setTimeout(press, 300);
  };
  setTimeout(press, 300);
}

function liqPop(w: LiqWarning): void {
  playAlarm(w.level);
  showPop({
    tone: 'danger',
    title: w.title,
    detail: w.detail,
    sticky: true,
    buttons: [
      { label: 'Add to position', primary: true, run: () => openPositionAction(w.coin, 'adjust') },
      { label: 'Close position', run: () => openPositionAction(w.coin, 'close') },
    ],
  });
  // Also in the bell and, in the app, the phone's notification shade (no second sound: the alarm has played).
  notify({ title: w.title, detail: w.detail, tone: 'down' }, { quiet: true, bellOnly: true });
  toShade({ title: w.title, body: w.detail, liqCoin: w.coin });
}

// A liquidation warning in the phone's notifications: its Add / Close buttons, or a tap, open the position.
if (typeof window !== 'undefined') {
  window.addEventListener(LIQ_ACTION_EVENT, (e) => {
    const d = (e as CustomEvent<{ coin: string; act: 'adjust' | 'close' | 'open' }>).detail;
    if (d.act === 'open') location.hash = `#/perps/${encodeURIComponent(d.coin)}`;
    else openPositionAction(d.coin, d.act);
  });
}

const liqStateKey = (address: string, testnet: boolean): string => `aretia-liq-pop:${testnet ? 'testnet' : 'mainnet'}:${address.toLowerCase()}`;

/**
 * Watches the followed perps account while Aretia is open and on screen: positions every few seconds, each position's price live (best bid
 * and ask, about ten times a second), and warns at 1% and 0.5% from liquidation. Returns a stop function.
 */
export function watchLiquidation(o: { address: () => string | null; testnet: boolean; client: HlAccountClient; stream: () => Promise<HlStream> }): () => void {
  let positions: PerpPosition[] = [];
  let addr: string | null = null;
  const mids: Record<string, number> = {};
  const subs = new Map<string, () => void>();
  let busy = false;

  const read = (): LiqWarnState => {
    try {
      return addr ? ((JSON.parse(localStorage.getItem(liqStateKey(addr, o.testnet)) ?? '{}') as LiqWarnState) ?? {}) : {};
    } catch {
      return {};
    }
  };
  let state: LiqWarnState = {};
  const check = (): void => {
    if (!addr || !popOn(LIQ_POP_KEY) || positions.length === 0) return;
    const r = liqWarnings(state, positions, mids);
    state = r.state;
    try {
      localStorage.setItem(liqStateKey(addr, o.testnet), JSON.stringify(state));
    } catch {
      // kept for this visit only
    }
    r.warnings.forEach(liqPop);
  };
  const follow = async (coins: Set<string>): Promise<void> => {
    for (const [c, off] of subs) {
      if (coins.has(c)) continue;
      off();
      subs.delete(c);
      delete mids[c];
    }
    const missing = [...coins].filter((c) => !subs.has(c));
    if (!missing.length) return;
    const s = await o.stream();
    for (const c of missing) if (!subs.has(c)) subs.set(c, s.onPrice(c, (px) => {
      mids[c] = px;
      check();
    }));
  };
  const tick = async (): Promise<void> => {
    const a = o.address();
    if (busy || document.visibilityState === 'hidden') return;
    if (!a || !popOn(LIQ_POP_KEY)) {
      positions = [];
      void follow(new Set());
      return;
    }
    busy = true;
    try {
      if (a !== addr) {
        addr = a;
        state = read();
      }
      const acc = await o.client.account(a);
      if (acc) {
        positions = acc.positions;
        liqWatch.at = Date.now();
        await follow(new Set(positions.filter((p) => p.liquidationPx !== null).map((p) => p.coin)));
        check();
      }
    } catch {
      // the next reading catches up
    } finally {
      busy = false;
    }
  };
  void tick();
  const id = setInterval(() => void tick(), LIQ_ACCOUNT_MS);
  return () => {
    clearInterval(id);
    void follow(new Set());
  };
}

const TREND_STATE_KEY = 'aretia-trend-pop';

/** Pops up one sharply rising token from the index now and then, while the page is on screen. Returns a stop function. */
export function watchTrending(o: { paused?: () => boolean } = {}): () => void {
  const tick = async (): Promise<void> => {
    if (!popOn(TREND_POP_KEY) || document.visibilityState === 'hidden' || o.paused?.()) return;
    // In the app, a phone the server alerts gets its trending tokens from there, open or closed: one source, not two.
    if (hasShade() && serverAlertsHere()) return;
    let prev: TrendState | null;
    try {
      prev = JSON.parse(localStorage.getItem(TREND_STATE_KEY) ?? 'null') as TrendState | null;
    } catch {
      prev = null;
    }
    // Too soon since the last one: do not even fetch.
    if (prev && Date.now() - prev.lastShown < 5 * 60_000) return;
    const page = await fetchIndexPage({ kind: 'trending', chain: '', window: 'h1', page: 1, size: 50, minLiquidityUsd: 10_000 });
    if (!page || (document.visibilityState as string) === 'hidden') return;
    const { pick, state } = pickTrend(prev, page.rows, Date.now());
    try {
      localStorage.setItem(TREND_STATE_KEY, JSON.stringify(state));
    } catch {
      // kept for this visit only
    }
    if (!pick) return;
    const h1 = pick.change.h1 ?? 0;
    const h24 = pick.change.h24 ?? 0;
    const pct = (n: number): string => `${n >= 0 ? '+' : ''}${n.toFixed(n >= 100 ? 0 : 1)}%`;
    const title = `${pick.symbol} is trending ${pct(h1 >= 8 ? h1 : h24)}`;
    const body = `${h1 >= 8 ? 'in the last hour' : 'today'} · ${pick.name} on ${pick.chain}. Tap to see the chart.`;
    // Also in the phone's notification shade (in the app); tapping it opens the token.
    toShade({ title, body, token: { chain: pick.chain, address: pick.address } });
    showPop({
      tone: 'up',
      icon: pick.icon,
      title: `${pick.symbol} is trending ${pct(h1 >= 8 ? h1 : h24)}`,
      detail: `${h1 >= 8 ? 'in the last hour' : 'today'} · ${pick.name} on ${pick.chain}. Tap to see the chart.`,
      ms: 10_000,
      onTap: () => window.dispatchEvent(new CustomEvent(SHOW_MARKET_EVENT, { detail: { chain: pick.chain, address: pick.address, symbol: pick.symbol, name: pick.name, icon: pick.icon, page: 'swings' } })),
    });
  };
  const first = setTimeout(() => void tick(), 45_000);
  const id = setInterval(() => void tick(), TREND_POLL_MS);
  return () => {
    clearTimeout(first);
    clearInterval(id);
  };
}
