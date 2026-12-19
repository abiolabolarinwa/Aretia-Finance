/**
 * The phone's Back button in the app. It undoes the last step, in order: whatever is open on top (the search, the sidebar, the
 * logo's sheet, a sheet, the swap window, a picker) closes first; then an open token page goes back to its list; then the previous
 * page in the app's own history opens; from a page with nothing before it, Back goes Home; only from Home does it leave the app (to
 * the background, as other apps do). The website is untouched: browsers have their own Back.
 */
import { isNativeApp } from '../lib/nativeApp';

export type BackStep = 'overlay' | 'token' | 'history' | 'home' | 'leave';

export interface BackState {
  overlayOpen: boolean;
  tokenOpen: boolean;
  canGoBack: boolean;
  onHome: boolean;
}

/** What one press of Back does. Pure. */
export function backStep(s: BackState): BackStep {
  if (s.overlayOpen) return 'overlay';
  if (s.tokenOpen) return 'token';
  if (s.canGoBack) return 'history';
  if (!s.onHome) return 'home';
  return 'leave';
}

/** Anything drawn over the page that Escape closes. */
const OVERLAYS = ['.wapp-peek', 'html.is-searching', '.wsb.is-open', '[data-wapp][data-more-open]', 'dialog[open]', '[data-swap-dialog]:not([hidden])', '.wapp-ssh:not([hidden])', '.wapp-pk:not([hidden])'];

interface AppPlugin {
  addListener(event: 'backButton', fn: (e: { canGoBack: boolean }) => void): Promise<unknown> | unknown;
  minimizeApp?(): Promise<void>;
  exitApp?(): Promise<void>;
}

export function initBackButton(): void {
  if (!isNativeApp()) return;
  const app = (window as unknown as { Capacitor?: { Plugins?: { App?: AppPlugin } } }).Capacitor?.Plugins?.App;
  if (!app) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  const press = (e: { canGoBack: boolean }): void => {
    const step = backStep({
      overlayOpen: OVERLAYS.some((s) => document.querySelector(s) !== null),
      // A token page, or a perps market's page, goes back to its list.
      tokenOpen: document.querySelector('.wapp-tp:not([hidden]) .wapp-tp__back, .wpp-detail .wpp-detail__back') !== null,
      canGoBack: e?.canGoBack === true && window.history.length > 1,
      onHome: (root?.dataset.view ?? 'dashboard') === 'dashboard',
    });
    if (step === 'overlay') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else if (step === 'token') document.querySelector<HTMLElement>('.wapp-tp:not([hidden]) .wapp-tp__back, .wpp-detail .wpp-detail__back')?.click();
    else if (step === 'history') window.history.back();
    else if (step === 'home') location.hash = '#/dashboard';
    else void Promise.resolve(app.minimizeApp ? app.minimizeApp() : app.exitApp?.()).catch(() => undefined);
  };
  try {
    // A listener of our own replaces Android's default (which left the app, or skipped the open sheet).
    void Promise.resolve(app.addListener('backButton', press)).catch(() => undefined);
  } catch {
    // no Back handling: Android's default stays
  }
}

/**
 * The website's own Back (browser button, phone swipe): while something is open on top, Back closes it instead of leaving the page.
 * Opening it adds one history step at the same address; closing it any other way takes that step out again, so history never fills
 * with dead steps. The app does this through initBackButton instead.
 */
export function initBrowserBackClosesOverlays(): void {
  if (isNativeApp()) return;
  const MARK = 'aretiaOverlay';
  const marked = (): boolean => (history.state as Record<string, unknown> | null)?.[MARK] === true;
  const anyOpen = (): boolean => OVERLAYS.some((s) => document.querySelector(s) !== null);
  let pushed = false;
  let ignoreNext = false;
  const sync = (): void => {
    const open = anyOpen();
    if (open && !pushed) {
      history.pushState({ ...((history.state as object | null) ?? {}), [MARK]: true }, '', location.href);
      pushed = true;
    } else if (!open && pushed) {
      pushed = false;
      // Only when the extra step is still the current one: after following a link it is not, and going back would undo the link.
      if (marked()) {
        ignoreNext = true;
        history.back();
      }
    }
  };
  // Capture, so the router (walletRoute) does not redraw the page for a step that only closed a sheet.
  window.addEventListener(
    'popstate',
    (e) => {
      if (ignoreNext) {
        ignoreNext = false;
        e.stopImmediatePropagation();
        return;
      }
      if (pushed && !marked()) {
        pushed = false;
        e.stopImmediatePropagation();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        // Two things were open: the one still showing gets its own step back.
        requestAnimationFrame(sync);
      }
    },
    true,
  );
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sync();
    });
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'data-more-open'] });
}
