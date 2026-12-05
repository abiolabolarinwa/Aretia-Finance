import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android and iPhone apps. They open the live wallet at aretiafinance.com inside a native shell, so the app and the website
 * are always the same pages and a web release reaches the app without a store release. Native-only features (device unlock,
 * push, phone wallet connection) are added as Capacitor plugins and only run inside the shell (see src/lib/nativeApp.ts).
 *
 * native-www/ is only the page shown when the site cannot be reached (no connection): it is not a copy of the website.
 */
const config: CapacitorConfig = {
  appId: 'org.aretiafinance.app',
  appName: 'Aretia Finance',
  webDir: 'native-www',
  server: {
    url: 'https://aretiafinance.com/wallet',
    cleartext: false,
    // Pages of Aretia itself open inside the app; any other address (a block explorer, a token's website) opens in the system browser.
    allowNavigation: ['aretiafinance.com', 'www.aretiafinance.com', 'aretiafinance.org', 'www.aretiafinance.org'],
    errorPath: 'index.html',
  },
  android: {
    allowMixedContent: false,
    // Edge to edge: the page draws under the status bar and the navigation bar and keeps clear of them itself (env(safe-area-inset-*)
    // in wallet/index.astro); the safe-area plugin below fixes the insets on older Android web views.
    adjustMarginsForEdgeToEdge: 'disable',
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SafeArea: { statusBarStyle: 'DARK', navigationBarStyle: 'DARK' },
    // Alerts shown by the app itself: the Aretia mark in the status bar (res/drawable/ic_stat_aretia.xml), not Android's blank default.
    LocalNotifications: { smallIcon: 'ic_stat_aretia', iconColor: '#0070C0' },
  },
  ios: {
    contentInset: 'automatic',
    limitsNavigationsToAppBoundDomains: false,
  },
};

export default config;
