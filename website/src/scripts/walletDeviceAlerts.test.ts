import { describe, expect, it } from 'vitest';
import { mayAutoRegister, perpsToWatch } from './walletDeviceAlerts';

describe('the app turning its own alerts on', () => {
  const ok = { off: false, trying: false, permission: 'granted' };
  it('does so when allowed, or when the phone was never asked', () => {
    expect(mayAutoRegister(ok)).toBe(true);
    expect(mayAutoRegister({ ...ok, permission: 'prompt' })).toBe(true);
  });
  it('never asks again after a no, after being switched off, or after a start that closed the app', () => {
    expect(mayAutoRegister({ ...ok, permission: 'denied' })).toBe(false);
    expect(mayAutoRegister({ ...ok, permission: 'prompt-with-rationale' })).toBe(false);
    expect(mayAutoRegister({ ...ok, permission: null })).toBe(false);
    expect(mayAutoRegister({ ...ok, off: true })).toBe(false);
    expect(mayAutoRegister({ ...ok, trying: true })).toBe(false);
  });
});

describe('the perps account the server watches', () => {
  it('stays the last one while the wallet has not reconnected, and stops when warnings are off or signed out', () => {
    expect(perpsToWatch('0xAB', '0xcd', true)).toBe('0xab');
    expect(perpsToWatch(null, '0xcd', true)).toBe('0xcd');
    expect(perpsToWatch('0xAB', '0xcd', false)).toBeNull();
    expect(perpsToWatch(null, null, true)).toBeNull();
  });
});
