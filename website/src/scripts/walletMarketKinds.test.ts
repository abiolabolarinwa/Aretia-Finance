// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { assetSwitch, requestAsset, takeRequestedAsset } from './walletMarketKinds';

describe('Tokens · Stocks (Perps is a tab of its own)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    location.hash = '#/swings';
  });

  it('marks the list on screen and hands the choice to Discover without leaving the page', () => {
    const picked: string[] = [];
    const box = assetSwitch('tokens', (a) => picked.push(a));
    const [tokens, stocks] = [...box.querySelectorAll('button')];
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Tokens', 'Stocks']);
    expect(tokens!.getAttribute('aria-pressed')).toBe('true');
    stocks!.click();
    tokens!.click();
    expect(picked).toEqual(['stocks']);
    expect(location.hash).toBe('#/swings');
  });

  it('without a handler, goes to Discover asking for the list chosen, once', () => {
    location.hash = '#/perps';
    const box = assetSwitch('perps');
    box.querySelectorAll('button')[1]!.click();
    expect(location.hash).toBe('#/swings');
    expect(takeRequestedAsset()).toBe('stocks');
    expect(takeRequestedAsset()).toBeNull();
    requestAsset('tokens');
    expect(takeRequestedAsset()).toBe('tokens');
  });
});
