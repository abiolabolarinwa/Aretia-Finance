import { describe, expect, it } from 'vitest';
import { nextNav } from './walletNavHide';

describe('nextNav (finger up hides, finger down shows)', () => {
  it('hides while reading on down the list, past a small wobble', () => {
    expect(nextNav(false, 400, 410, 0).hidden).toBe(false);
    expect(nextNav(false, 100, 400, 0).hidden).toBe(true);
  });
  it('comes back as soon as the list is scrolled back up', () => {
    expect(nextNav(true, 400, 390, 50).hidden).toBe(false);
  });
  it('stays away on a tiny upward wobble', () => {
    expect(nextNav(true, 400, 396, 50).hidden).toBe(true);
  });
  it('is always there at the top', () => {
    expect(nextNav(true, 100, 4, 30).hidden).toBe(false);
  });
});
