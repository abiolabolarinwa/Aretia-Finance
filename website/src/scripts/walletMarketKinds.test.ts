// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { assetSwitch, requestAsset, takeRequestedAsset } from './walletMarketKinds';

describe('Tokens · Perps · Stocks', () => {
  beforeEach(() => {
    sessionStorage.clear();
    location.hash = '#/swings';
  });

  it('marks the list on screen and hands every choice, Perps included, to Markets without leaving the page', () => {
    const picked: string[] = [];
    const box = assetSwitch('tokens', (a) => picked.push(a));
    const [tokens, perps, stocks] = [...box.querySelectorAll('button')];
    expect([tokens, perps, stocks].map((b) => b!.textContent)).toEqual(['Tokens', 'Perps', 'Stocks']);
    expect(tokens!.getAttribute('aria-pressed')).toBe('true');
    stocks!.click();
    tokens!.click();
    perps!.click();
    expect(picked).toEqual(['stocks', 'perps']);
    expect(location.hash).toBe('#/swings');
  });

  it('from the Perps page without a handler, Perps stays and the others go to Markets', () => {
    location.hash = '#/perps';
    const box = assetSwitch('perps');
    box.querySelectorAll('button')[1]!.click();
    expect(location.hash).toBe('#/perps');
  });

  it('from the Perps page, goes to Markets asking for the list chosen, once', () => {
    location.hash = '#/perps';
    const box = assetSwitch('perps');
    box.querySelectorAll('button')[2]!.click();
    expect(location.hash).toBe('#/swings');
    expect(takeRequestedAsset()).toBe('stocks');
    expect(takeRequestedAsset()).toBeNull();
    requestAsset('tokens');
    expect(takeRequestedAsset()).toBe('tokens');
  });
});
