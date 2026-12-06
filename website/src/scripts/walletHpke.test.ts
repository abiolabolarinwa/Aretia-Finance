import { describe, expect, it } from 'vitest';
import { newRecipient, open, sealForTest, unb64 } from './walletHpke';

describe('key export decryption', () => {
  it('opens what was sealed to the one-time key', () => {
    const r = newRecipient();
    expect(unb64(r.publicKey).length).toBe(91);
    const s = sealForTest(r.publicKey, '0xabc123');
    expect(open(r, s.enc, s.ciphertext)).toBe('0xabc123');
  });
  it('opens a message sealed by an independent HPKE implementation (Python cryptography 49)', () => {
    const secret = Uint8Array.from('4cf1748d854e0cb2c83eefac68057813bd150f2ffd0fdf469459cf7299ac034d'.match(/../g)!.map((h) => parseInt(h, 16)));
    const enc = 'BPRr7ebbPiWi4DzmNvqAZ+p5aKORzBQvuJal8nPomCCi0sP3Cv9DH04hKJgxUftEcs3dKzdBQ2+5+WEJpO0WkpQ=';
    expect(open({ secret, publicKey: '' }, enc, 'Y2QaBda78OyIQAL/lvxK1N+XDfP4cN2JIytfmHKJgQ==')).toBe('5Jx9privkeyTEST');
  });
  it('fails with another key', () => {
    const s = sealForTest(newRecipient().publicKey, 'secret');
    expect(() => open(newRecipient(), s.enc, s.ciphertext)).toThrow();
  });
});
