import { describe, expect, it } from 'vitest';
import { nextNav } from './walletNavHide';

describe('nextNav', () => {
  it('stays while reading on down the list', () => {
    expect(nextNav(false, 100, 400, 0).hidden).toBe(false);
  });
  it('hides on scrolling back up, past a small wobble', () => {
    expect(nextNav(false, 400, 390, 0).hidden).toBe(false);
    expect(nextNav(false, 400, 350, 0).hidden).toBe(true);
  });
  it('comes back on scrolling down again, and always at the top', () => {
    expect(nextNav(true, 350, 380, -50).hidden).toBe(false);
    expect(nextNav(true, 100, 4, -30).hidden).toBe(false);
  });
});
