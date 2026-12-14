/**
 * The Android and iPhone apps draw the page edge to edge, under the status bar and the navigation bar (the safe-area plugin,
 * @capacitor-community/safe-area). This keeps the bars' icons readable: light icons on a dark page (and on Home's indigo top), dark
 * icons on a light page. Nothing happens on the website.
 */
import { isNativeApp } from '../lib/nativeApp';

type Style = 'DARK' | 'LIGHT';
interface SafeAreaPlugin {
  setSystemBarsStyle(o: { style: Style; type?: 'STATUS_BAR' | 'NAVIGATION_BAR' | null }): Promise<void>;
}

/** Which icon style each bar needs. `DARK` means a dark background, so light icons. Pure. */
export function barStyles(theme: string | undefined, homeIndigo: boolean): { status: Style; navigation: Style } {
  const page: Style = theme === 'light' ? 'LIGHT' : 'DARK';
  return { status: homeIndigo ? 'DARK' : page, navigation: page };
}

export function initSystemBars(): void {
  if (!isNativeApp()) return;
  const plugin = (window as unknown as { Capacitor?: { Plugins?: { SafeArea?: SafeAreaPlugin } } }).Capacitor?.Plugins?.SafeArea;
  if (!plugin) return;
  const root = document.querySelector<HTMLElement>('[data-wapp]');
  let last = '';
  const apply = (): void => {
    const home = root?.dataset.view === 'dashboard' && root.dataset.connected === 'true';
    // The launch screen is dark whatever the theme: both bars go dark with it, so it fills the whole screen (owner 2026-12-14).
    const h = document.documentElement;
    const launch = h.hasAttribute('data-signin') || h.hasAttribute('data-signin-boot');
    const s = launch ? { status: 'DARK' as const, navigation: 'DARK' as const } : barStyles(h.dataset.theme, home);
    const key = `${s.status}/${s.navigation}`;
    if (key === last) return;
    last = key;
    // The plugin's answer is not always a promise (in the app it can come back as nothing), and the bars must never stop the page: any
    // answer, or any error, is ignored.
    for (const [style, type] of [[s.status, 'STATUS_BAR'], [s.navigation, 'NAVIGATION_BAR']] as const) {
      try {
        void Promise.resolve(plugin.setSystemBarsStyle({ style, type })).catch(() => undefined);
      } catch {
        // the bars keep their last style
      }
    }
  };
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-signin', 'data-signin-boot'] });
  if (root) new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ['data-view', 'data-connected'] });
  apply();
}
