// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_EVM_EVENT, DISCONNECT_EVM_EVENT, connectError, initEvmConnect, metamaskWcLink, readSaved } from './walletEvmConnect';
import type { EvmSession } from '../swings/chains/evmSession';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('MetaMask from the Connect picker', () => {
  beforeEach(() => localStorage.clear());

  it('connects the installed wallet the picker names, keeps the choice and tells the picker', async () => {
    const setEvm = vi.fn();
    (window as unknown as { AretiaWallet: unknown }).AretiaWallet = { setEvm };
    const session = {
      account: null as string | null,
      walletName: null,
      discover: vi.fn(async () => [{ info: { uuid: 'u-1', name: 'MetaMask', rdns: 'io.metamask', icon: null } }]),
      connect: vi.fn(async () => '0xabc0000000000000000000000000000000000001'),
      disconnect: vi.fn(async () => undefined),
      resume: vi.fn(async () => '0xabc0000000000000000000000000000000000001'),
    };
    const onAccount = vi.fn();
    const c = initEvmConnect({ session: session as unknown as EvmSession, projectId: '', onAccount });
    window.dispatchEvent(new CustomEvent(CONNECT_EVM_EVENT, { detail: { rdns: 'io.metamask' } }));
    await tick();
    await tick();
    expect(session.connect).toHaveBeenCalledWith('u-1');
    expect(onAccount).toHaveBeenCalledWith('0xabc0000000000000000000000000000000000001', 'MetaMask');
    expect(setEvm).toHaveBeenLastCalledWith({ name: 'MetaMask', address: '0xabc0000000000000000000000000000000000001', busy: false, error: null });
    expect(readSaved(localStorage)).toEqual({ name: 'MetaMask', via: 'injected' });

    // The next visit takes it up again without asking.
    onAccount.mockClear();
    await c.resume();
    expect(session.resume).toHaveBeenCalledWith('MetaMask');
    expect(onAccount).toHaveBeenCalledWith('0xabc0000000000000000000000000000000000001', 'MetaMask');

    window.dispatchEvent(new Event(DISCONNECT_EVM_EVENT));
    expect(session.disconnect).toHaveBeenCalled();
    expect(onAccount).toHaveBeenLastCalledWith(null, null);
    expect(readSaved(localStorage)).toBeNull();
  });

  it('says plainly when the phone wallet cannot be reached or was cancelled', async () => {
    const setEvm = vi.fn();
    (window as unknown as { AretiaWallet: unknown }).AretiaWallet = { setEvm };
    const session = { account: null, walletName: null, discover: vi.fn(async () => []), connect: vi.fn(), disconnect: vi.fn(async () => undefined), resume: vi.fn() };
    initEvmConnect({ session: session as unknown as EvmSession, projectId: 'not-set', onAccount: vi.fn() });
    window.dispatchEvent(new CustomEvent(CONNECT_EVM_EVENT, { detail: { via: 'metamask' } }));
    await tick();
    expect(setEvm.mock.lastCall![0].error).toMatch(/WalletConnect is not set up/);
    expect(connectError(new Error('User rejected the request.'))).toMatch(/cancelled/);
  });

  it('opens the MetaMask app with the pairing', () => {
    expect(metamaskWcLink('wc:abc@2?relay-protocol=irn&symKey=1')).toBe('https://metamask.app.link/wc?uri=wc%3Aabc%402%3Frelay-protocol%3Dirn%26symKey%3D1');
  });

  it('uses MetaMask\'s own scheme inside the Aretia app, where the web link would open Chrome', () => {
    expect(metamaskWcLink('wc:abc@2', true)).toBe('metamask://wc?uri=wc%3Aabc%402');
  });
});
