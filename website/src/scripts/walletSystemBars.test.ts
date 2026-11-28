import { describe, expect, it } from 'vitest';
import { barStyles } from './walletSystemBars';

describe('system bar icons in the app', () => {
  it('uses light icons on the dark page and on Home\'s indigo top', () => {
    expect(barStyles('dark', false)).toEqual({ status: 'DARK', navigation: 'DARK' });
    expect(barStyles('light', true)).toEqual({ status: 'DARK', navigation: 'LIGHT' });
  });
  it('uses dark icons on a light page', () => {
    expect(barStyles('light', false)).toEqual({ status: 'LIGHT', navigation: 'LIGHT' });
  });
});
