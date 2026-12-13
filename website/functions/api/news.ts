/**
 * Cloudflare Pages Function for /api/news: the latest crypto and markets headlines from publishers' own public RSS feeds, newest first,
 * each tagged with the tokens it names. Only the headline, the publisher, the time and the link to the full story are shown (the
 * stories themselves stay on the publishers' sites). Kept 60 seconds at the edge, so every visitor shares one read a minute.
 */
import { parseFeed, tagTokens, type NewsItem } from '../../api/_news';

const FEEDS: readonly { source: string; url: string }[] = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'Decrypt', url: 'https://decrypt.co/feed' },
  { source: 'The Block', url: 'https://www.theblock.co/rss.xml' },
];

export async function onRequestGet(): Promise<Response> {
  const lists = await Promise.all(
    FEEDS.map(async (f) => {
      try {
        const res = await fetch(f.url, { headers: { accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(6000), cf: { cacheTtl: 60, cacheEverything: true } } as RequestInit);
        if (!res.ok) return [] as NewsItem[];
        return parseFeed(await res.text(), f.source);
      } catch {
        return [] as NewsItem[];
      }
    }),
  );
  const seen = new Set<string>();
  const items = lists
    .flat()
    .filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)))
    .sort((a, b) => b.at - a.at)
    .slice(0, 60)
    .map((i) => ({ ...i, tokens: tagTokens(i.title) }));
  return new Response(JSON.stringify({ data: items, at: Date.now() }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=30, s-maxage=60' },
  });
}
