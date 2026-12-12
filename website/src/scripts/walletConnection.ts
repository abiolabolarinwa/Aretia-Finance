/**
 * Losing the internet keeps the page (owner, 2026-12-12): instead of a full-screen error, a calm bar at the top says the connection
 * dropped, that funds are safe in the wallet, and that Aretia is reconnecting by itself. It checks every few seconds and, once the
 * site answers again, says "Back online" for a moment and refreshes the page's figures (the wallet's own refresh), not the whole page.
 */

const PROBE_MS = 4000;

/** Whether the site answers (any answer counts: only a network failure means offline). */
async function siteAnswers(): Promise<boolean> {
  try {
    await fetch(`/manifest.webmanifest?ping=${Date.now()}`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(3500) });
    return true;
  } catch {
    return false;
  }
}

let bar: HTMLElement | null = null;
let offline = false;
let timer = 0;

function show(state: 'offline' | 'back'): void {
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'wcx';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    document.body.append(bar);
  }
  bar.dataset.state = state;
  bar.innerHTML =
    state === 'offline'
      ? '<span class="wcx__dot" aria-hidden="true"></span><span><strong>You’re offline.</strong> Your funds are safe in your wallet. Reconnecting…</span>'
      : '<span class="wcx__dot" aria-hidden="true"></span><span><strong>Back online.</strong></span>';
  bar.hidden = false;
}

function goneOffline(): void {
  if (offline) return;
  offline = true;
  document.documentElement.classList.add('is-offline');
  show('offline');
  window.clearInterval(timer);
  timer = window.setInterval(() => void check(), PROBE_MS);
}

async function check(): Promise<void> {
  if (!(await siteAnswers())) return;
  offline = false;
  window.clearInterval(timer);
  document.documentElement.classList.remove('is-offline');
  show('back');
  // The page's own refresh (balances, lists) rather than reloading the page.
  document.querySelector<HTMLElement>('[data-refresh]:not([hidden])')?.click();
  window.dispatchEvent(new Event('aretia:back-online'));
  window.setTimeout(() => {
    if (!offline && bar) bar.hidden = true;
  }, 2500);
}

/** True while the page believes it is offline (pull to refresh waits instead of reloading). */
export const isOffline = (): boolean => offline || navigator.onLine === false;

export function initConnection(): void {
  window.addEventListener('offline', goneOffline);
  window.addEventListener('online', () => void check());
  if (navigator.onLine === false) goneOffline();
}
