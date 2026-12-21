import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS build helper
import { lockPage, pagePolicy } from './pageCsp.mjs';

const h = (s: string): string => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;

describe('script lock', () => {
  it('lists the page’s own inline scripts by hash and never allows inline or eval as a whole', () => {
    const p = pagePolicy('<head><script>a()</script><script type="module">b()</script><script src="/x.js"></script><script type="application/ld+json">{}</script></head>') as string;
    expect(p).toContain(h('a()'));
    expect(p).toContain(h('b()'));
    expect(p).not.toContain(h('{}'));
    expect(p).not.toContain("'unsafe-inline'");
    expect(p).not.toContain("'unsafe-eval'");
    expect(p).not.toContain("'unsafe-hashes'");
    expect(p).not.toMatch(/ https:( |;)|\*/);
  });
  it('hashes event handlers as the browser reads them', () => {
    const p = pagePolicy('<div class="x" onclick="go(&quot;a&quot;)"></div>') as string;
    expect(p).toContain(h('go("a")'));
    expect(p).toContain("'unsafe-hashes'");
  });
  it('hashes Windows line ends as plain ones', () => {
    expect(pagePolicy('<script>a\r\nb</script>')).toContain(h('a\nb'));
  });
  it('goes after the charset and before the first script, once', () => {
    const out = lockPage('<html><head><meta charset="utf-8"><script>a()</script></head></html>') as string;
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<script>'));
    expect(out.indexOf('charset')).toBeLessThan(out.indexOf('Content-Security-Policy'));
    expect(lockPage(out)).toBe(out);
  });
});
