import { describe, expect, it } from 'vitest';
import { parseFeed, tagTokens } from './_news';

describe('news feed reading', () => {
  it('reads RSS items, decodes text and skips incomplete ones', () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[Bitcoin tops $100K &amp; more]]></title><link>https://example.com/a</link><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate></item>
      <item><title>No link</title><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate></item>
      <item><title>Plain http</title><link>http://example.com/b</link><pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate></item>
    </channel></rss>`;
    const items = parseFeed(xml, 'Test');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Bitcoin tops $100K & more', url: 'https://example.com/a', source: 'Test' });
  });
  it('reads Atom entries', () => {
    const xml = `<feed><entry><title>Solana ETF</title><link href="https://example.com/c"/><updated>2026-12-12T10:00:00Z</updated></entry></feed>`;
    expect(parseFeed(xml, 'Atom')[0]?.url).toBe('https://example.com/c');
  });
  it('tags tokens by whole word', () => {
    expect(tagTokens('Ethereum and Solana rally as Bitcoin holds')).toEqual(['BTC', 'ETH', 'SOL']);
    expect(tagTokens('Solstice is coming')).toEqual([]);
  });
});
