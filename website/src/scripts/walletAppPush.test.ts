import { afterEach, describe, expect, it, vi } from 'vitest';
import { initAppPushTaps, safeAlertPath, tokenFromAlertPath } from './walletAppPush';

describe('opening a tapped phone notification', () => {
  it('opens only a path on this site', () => {
    expect(safeAlertPath('/wallet/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')).toBe('/wallet/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(safeAlertPath('/wallet#/favourites')).toBe('/wallet#/favourites');
    expect(safeAlertPath('https://evil.example/x')).toBeNull();
    expect(safeAlertPath('//evil.example')).toBeNull();
    expect(safeAlertPath('javascript:alert(1)')).toBeNull();
    expect(safeAlertPath(undefined)).toBeNull();
  });
});

describe('the token an alert links to', () => {
  it('reads the wallet token page and the public token page', () => {
    const a = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
    expect(tokenFromAlertPath(`/wallet/solana/${a}`)).toEqual({ chain: 'solana', address: a });
    expect(tokenFromAlertPath(`/token#/solana/${a}`)).toEqual({ chain: 'solana', address: a });
  });
  it('is null for a list page or nothing', () => {
    expect(tokenFromAlertPath('/wallet#/favourites')).toBeNull();
    expect(tokenFromAlertPath(null)).toBeNull();
  });
});

describe('an alert that arrives while the app is open', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the phone's own notifications once, with no second card inside the app", async () => {
    let arrive: ((n: { title: string; body: string }) => void) | undefined;
    const schedule = vi.fn(async (o: { notifications: { title: string }[] }) => void o);
    const createElement = vi.fn(() => {
      throw new Error('drew a card inside the app');
    });
    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          PushNotifications: { addListener: async (e: string, f: never) => void (e === 'pushNotificationReceived' && (arrive = f)) },
          LocalNotifications: { checkPermissions: async () => ({ display: 'granted' }), schedule },
        },
      },
    });
    vi.stubGlobal('document', { createElement });
    initAppPushTaps();
    arrive!({ title: 'BONK ▲ +12.0%', body: '$1' });
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledTimes(1));
    expect(schedule.mock.calls[0]![0].notifications.map((n) => n.title)).toEqual(['BONK ▲ +12.0%']);
    expect(createElement).not.toHaveBeenCalled();
  });
});
