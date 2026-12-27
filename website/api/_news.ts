/** Headlines from RSS feeds (functions/api/news.ts). Pure, so it can be tested without the network. */

export interface NewsItem {
  title: string;
  url: string;
  source: string;
  /** Published, ms. */
  at: number;
  tokens?: string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** The character a numeric entity stands for; nothing for a number that is no character, so one bad headline does not lose the feed. */
const char = (code: number): string => (code <= 0x10ffff ? String.fromCodePoint(code) : '');
function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n: string) => char(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => char(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}
const tag = (block: string, name: string): string | null => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? decode(m[1]!) : null;
};

/** The items of an RSS 2.0 or Atom feed: title, https link and time; anything without all three is left out. */
export function parseFeed(xml: string, source: string): NewsItem[] {
  const out: NewsItem[] = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  for (const b of blocks.slice(0, 40)) {
    const title = tag(b, 'title');
    let url = tag(b, 'link');
    if (!url) url = /<link[^>]*href="([^"]+)"/i.exec(b)?.[1] ?? null;
    const when = tag(b, 'pubDate') ?? tag(b, 'published') ?? tag(b, 'updated') ?? tag(b, 'dc:date');
    const at = when ? Date.parse(when) : NaN;
    if (!title || !url || !/^https:\/\//.test(url) || !Number.isFinite(at)) continue;
    out.push({ title: title.slice(0, 240), url, source, at });
  }
  return out;
}

/** Tokens a headline names, by ticker or name (whole words). */
const TOKENS: readonly [string, RegExp][] = [
  ['BTC', /\b(bitcoin|btc)\b/i],
  ['ETH', /\b(ethereum|ether|eth)\b/i],
  ['SOL', /\b(solana|sol)\b/i],
  ['BNB', /\b(bnb|binance coin)\b/i],
  ['XRP', /\b(xrp|ripple)\b/i],
  ['DOGE', /\b(dogecoin|doge)\b/i],
  ['ADA', /\b(cardano|ada)\b/i],
  ['HYPE', /\b(hyperliquid|hype)\b/i],
  ['POL', /\b(polygon|pol|matic)\b/i],
  ['AVAX', /\b(avalanche|avax)\b/i],
  ['LINK', /\b(chainlink)\b/i],
  ['TON', /\b(toncoin|ton)\b/i],
  ['TRX', /\b(tron|trx)\b/i],
  ['SUI', /\b(sui)\b/i],
  ['PEPE', /\b(pepe)\b/i],
  ['USDC', /\b(usdc)\b/i],
  ['USDT', /\b(tether|usdt)\b/i],
];
export function tagTokens(title: string): string[] {
  return TOKENS.filter(([, re]) => re.test(title)).map(([t]) => t).slice(0, 4);
}
