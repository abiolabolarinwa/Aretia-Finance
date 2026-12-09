import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Aretia Admin: a separate Android app for the owner, opening the private owner page (/owner-admin) to watch revenue and activity.
 * Like the main app it shows the live site, so a web release reaches it without a rebuild. The server still decides who sees
 * anything (ADMIN_WALLETS); this app has no special access. Sign-in goes to Phantom or Solflare and back on aretiaadmin://.
 * Build: from website/admin-app, `npx cap sync android`, then open admin-app/android in Android Studio.
 */
const config: CapacitorConfig = {
  appId: 'com.aretiafinance.admin',
  appName: 'Aretia Admin',
  webDir: 'native-www',
  // ownerAdmin.ts / walletDeeplinkCore.ts look for this mark to use the Admin app's own return link.
  appendUserAgent: 'AretiaAdmin',
  server: {
    url: 'https://aretiafinance.com/owner-admin',
    cleartext: false,
    allowNavigation: ['aretiafinance.com', 'www.aretiafinance.com'],
    errorPath: 'index.html',
  },
  android: {
    allowMixedContent: false,
    adjustMarginsForEdgeToEdge: 'auto',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
