import { describe, expect, it } from 'vitest';
import { backStep } from './walletBack';

const s = (over: Partial<Parameters<typeof backStep>[0]> = {}) => ({ overlayOpen: false, tokenOpen: false, canGoBack: false, onHome: true, ...over });

describe('the phone Back button in the app', () => {
  it('closes what is open on top first, even over a token page', () => {
    expect(backStep(s({ overlayOpen: true, tokenOpen: true, canGoBack: true }))).toBe('overlay');
  });
  it('then takes an open token page back to its list', () => {
    expect(backStep(s({ tokenOpen: true, canGoBack: true }))).toBe('token');
  });
  it('then opens the previous page', () => {
    expect(backStep(s({ canGoBack: true, onHome: false }))).toBe('history');
  });
  it('goes Home from a page with nothing before it, and only leaves the app from Home', () => {
    expect(backStep(s({ onHome: false }))).toBe('home');
    expect(backStep(s())).toBe('leave');
  });
});
