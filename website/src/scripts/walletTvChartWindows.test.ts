// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { roomForChartWindows } from './walletTvChart';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('room for the chart library windows', () => {
  it('gives the chart the full screen while a window is open, and gives it back when it closes', async () => {
    const host = document.createElement('div');
    const frameDoc = document.implementation.createHTMLDocument('chart');
    const layer = frameDoc.createElement('div');
    layer.id = 'overlap-manager-root';
    frameDoc.body.append(layer);
    const stop = roomForChartWindows(host, frameDoc);
    expect(host.classList.contains('wapp-tv--window')).toBe(false);

    const menu = frameDoc.createElement('div');
    menu.setAttribute('role', 'menu');
    layer.append(menu);
    await tick();
    expect(host.classList.contains('wapp-tv--window')).toBe(false);

    const dialog = frameDoc.createElement('div');
    dialog.setAttribute('data-dialog-name', 'Settings');
    layer.append(dialog);
    await tick();
    expect(host.classList.contains('wapp-tv--window')).toBe(true);

    dialog.remove();
    await tick();
    expect(host.classList.contains('wapp-tv--window')).toBe(false);

    layer.append(dialog);
    await tick();
    stop();
    expect(host.classList.contains('wapp-tv--window')).toBe(false);
  });
});
