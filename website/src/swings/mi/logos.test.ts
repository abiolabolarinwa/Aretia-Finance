import { describe, expect, it } from 'vitest';
import { checksumAddress, cleanImageUrl, imageFromUri } from './logos';
import { logoDue } from './store';

describe('token logos', () => {
  it('keeps only safe https picture addresses, turning IPFS and Arweave links into gateways', () => {
    expect(cleanImageUrl('ipfs://Qm123')).toBe('https://ipfs.io/ipfs/Qm123');
    expect(cleanImageUrl('ar://abc')).toBe('https://arweave.net/abc');
    expect(cleanImageUrl('http://x.com/a.png')).toBeNull();
    expect(cleanImageUrl('javascript:alert(1)')).toBeNull();
    expect(cleanImageUrl('https://x.com/a b.png')).toBeNull();
  });
  it('reads the image from a metadata file, or uses a picture link as it is', async () => {
    const f = (async () => new Response(JSON.stringify({ image: 'ipfs://QmPic' }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    expect(await imageFromUri('https://meta.example/x.json', f)).toBe('https://ipfs.io/ipfs/QmPic');
    expect(await imageFromUri('https://cdn.example/logo.png', f)).toBe('https://cdn.example/logo.png');
  });
  it('writes EVM addresses in checksummed form', () => {
    expect(checksumAddress('0x2260fac5e5542a773aa44fbcfedf7c193bc2c599')).toBe('0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599');
    expect(checksumAddress('nope')).toBeNull();
  });
  it('looks again after a week when none was found, after a month when one was', () => {
    const now = 100 * 86_400_000;
    expect(logoDue(undefined, undefined, now)).toBe(true);
    expect(logoDue(null, now - 3 * 86_400_000, now)).toBe(false);
    expect(logoDue(null, now - 8 * 86_400_000, now)).toBe(true);
    expect(logoDue('https://a/b.png', now - 20 * 86_400_000, now)).toBe(false);
  });
});
