// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { initBrowserBackClosesOverlays } from './walletBack';

const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 40));

describe('browser Back on the website', () => {
  it('closes an open sheet instead of leaving, and takes its step out when the sheet is closed another way', async () => {
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
    document.body.innerHTML = '<div class="wapp-ssh" hidden></div>';
    const sheet = document.querySelector<HTMLElement>('.wapp-ssh')!;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') sheet.hidden = true;
    });
    initBrowserBackClosesOverlays();
    const start = history.length;

    sheet.hidden = false;
    await frame();
    expect(history.length).toBe(start + 1);
    expect((history.state as { aretiaOverlay?: boolean }).aretiaOverlay).toBe(true);

    const routed = vi.fn();
    window.addEventListener('popstate', routed);
    history.back();
    await frame();
    expect(sheet.hidden).toBe(true);
    expect(routed).not.toHaveBeenCalled();

    sheet.hidden = false;
    await frame();
    expect((history.state as { aretiaOverlay?: boolean }).aretiaOverlay).toBe(true);
    sheet.hidden = true;
    await frame();
    await frame();
    expect((history.state as { aretiaOverlay?: boolean } | null)?.aretiaOverlay).not.toBe(true);
    expect(routed).not.toHaveBeenCalled();
  });
});
