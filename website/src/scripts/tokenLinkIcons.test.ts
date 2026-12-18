import { describe, expect, it } from 'vitest';
import { linkIconSvg, linkKind } from './tokenLinkIcons';

describe('token page link icons', () => {
  it('knows a link by its address first, then its name', () => {
    expect(linkKind('Twitter', 'https://x.com/chainlink')).toBe('x');
    expect(linkKind('Website', 'https://twitter.com/foo')).toBe('x');
    expect(linkKind('Telegram', 'https://t.me/foo')).toBe('telegram');
    expect(linkKind('Docs', 'https://docs.chain.link')).toBe('docs');
    expect(linkKind('Chainlink Blog', 'https://blog.chain.link')).toBe('blog');
    expect(linkKind('Website', 'https://chain.link')).toBe('website');
    expect(linkKind('LinkedIn', 'https://www.linkedin.com/company/x')).toBe('linkedin');
  });
  it('gives anything unknown the plain link icon', () => {
    expect(linkKind('Shop', 'https://example.com')).toBe('link');
    expect(linkKind('Shop', 'not a url')).toBe('link');
    expect(linkIconSvg('link')).toMatch(/^<svg[^>]*aria-hidden="true"/);
  });
});
