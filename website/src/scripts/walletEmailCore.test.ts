import { describe, expect, it, vi } from 'vitest';
import { base58Decode, cleanCode, emailError, fromBase64, isPlainText, isPrivyAppId, looksLikeEmail, signatureBytes, toBase64, wrapEvmProvider } from './walletEmailCore';

describe('email sign-in helpers', () => {
  it('is off unless the app id looks real', () => {
    expect(isPrivyAppId(undefined)).toBe(false);
    expect(isPrivyAppId('')).toBe(false);
    expect(isPrivyAppId('your-app-id')).toBe(false);
    expect(isPrivyAppId('clabcdefghijklmnopqrstuvw')).toBe(true);
  });

  it('checks emails and cleans codes', () => {
    expect(looksLikeEmail('a@b.co')).toBe(true);
    expect(looksLikeEmail('a@b')).toBe(false);
    expect(looksLikeEmail('not an email')).toBe(false);
    expect(cleanCode(' 12-34 56 ')).toBe('123456');
    expect(cleanCode('1234567')).toBe('123456');
  });

  it('says what went wrong in plain words', () => {
    expect(emailError(new Error('Invalid code'))).toMatch(/code did not work/);
    expect(emailError(new Error('Too many requests'))).toMatch(/Too many/);
    expect(emailError(new Error('Origin not allowed'))).toMatch(/not set up/);
    expect(emailError('weird')).toMatch(/did not work/);
  });

  it('decodes a Solana address to its 32-byte key', () => {
    const k = base58Decode('11111111111111111111111111111111');
    expect(k.length).toBe(32);
    expect(Array.from(k).every((x) => x === 0)).toBe(true);
    expect(base58Decode('So11111111111111111111111111111111111111112').length).toBe(32);
    expect(() => base58Decode('0OIl')).toThrow();
  });

  it('round-trips base64 and reads signatures in either encoding', () => {
    const b = Uint8Array.from([0, 1, 2, 250, 255]);
    expect(Array.from(fromBase64(toBase64(b)))).toEqual(Array.from(b));
    const sig = new Uint8Array(64).fill(7);
    expect(Array.from(signatureBytes(toBase64(sig)))).toEqual(Array.from(sig));
    expect(signatureBytes(sig)).toBe(sig);
  });

  it('answers account requests itself and passes signing on', async () => {
    const inner = { request: vi.fn(async () => '0xsig') };
    const p = wrapEvmProvider(inner, '0xabc');
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual(['0xabc']);
    expect(inner.request).not.toHaveBeenCalled();
    expect(await p.request({ method: 'eth_signTypedData_v4', params: ['0xabc', '{"primaryType":"Agent"}'] })).toBe('0xsig');
    expect(inner.request).toHaveBeenCalledOnce();
    // What hands over the wallet never reaches the signer.
    await expect(p.request({ method: 'eth_sign', params: ['0xabc', '0x00'] })).rejects.toThrow(/protect your money/);
    expect(inner.request).toHaveBeenCalledOnce();
  });

  it('tells readable messages from a transaction dressed up as one', () => {
    expect(isPlainText(new TextEncoder().encode('Sign in to Aretia\nNonce: 12 é'))).toBe(true);
    expect(isPlainText(Uint8Array.from([1, 0, 1, 3, 200, 7]))).toBe(false);
  });
});
