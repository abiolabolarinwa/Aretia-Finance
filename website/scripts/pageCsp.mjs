/**
 * Script lock (2026-12-21): only Aretia's own scripts may run on Aretia's pages. Email and Google wallets sign without a pop-up, so a
 * foreign script on the page could spend from them; this is the wall that stops one from running at all, even if some text or link ever
 * slipped through unescaped. After the build every page gets its own Content-Security-Policy <meta>, listing this site, the two outside
 * scripts it uses, and the SHA-256 of each inline script it was built with. Anything else (an injected <script>, an onclick, a javascript:
 * link, eval) is refused by the browser.
 *
 * It is a <meta>, not a header, because the hashes differ per page. It goes after the charset, so what the phone app's shell puts at the very top of
 * <head> still runs.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Cloudflare's page counter, and the check Privy shows when a sign-in looks automated. */
export const SCRIPT_HOSTS = ['https://static.cloudflareinsights.com', 'https://challenges.cloudflare.com'];

const sha = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
/** The browser hashes a script after turning Windows line ends into plain ones. */
const lf = (t) => t.replace(/\r\n?/g, '\n');
const unescapeAttr = (t) => t.replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Types the browser runs; data blocks (JSON) need no hash. */
const runs = (attrs) => {
  const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase();
  return !type || type === 'module' || type === 'text/javascript' || type === 'application/javascript';
};

/** The policy for one page. Pure. */
export function pagePolicy(html) {
  const hashes = new Set();
  let handlers = false;
  const markup = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_, attrs, code) => {
    if (!/\bsrc\s*=/i.test(attrs) && runs(attrs)) hashes.add(sha(lf(code)));
    return '';
  }).replace(/<!--[\s\S]*?-->/g, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
  for (const tag of markup.match(/<[a-z][^\s>]*(?:\s+(?:"[^"]*"|'[^']*'|[^"'>])*)?>/gi) ?? []) {
    for (const m of tag.matchAll(/\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      handlers = true;
      hashes.add(sha(lf(unescapeAttr(m[1] ?? m[2] ?? ''))));
    }
  }
  return `script-src 'self' 'wasm-unsafe-eval' ${SCRIPT_HOSTS.join(' ')}${handlers ? " 'unsafe-hashes'" : ''}${hashes.size ? ` ${[...hashes].join(' ')}` : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`;
}

/** Puts the policy into a page, before its first script. A page with neither <head> nor charset, or one already carrying a policy, is returned as it is. Pure. */
export function lockPage(html) {
  if (/http-equiv=["']?Content-Security-Policy/i.test(html)) return html;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${pagePolicy(html)}">`;
  const at = /<head\b[^>]*>(?:\s*<meta\s+charset=[^>]*>)?/i.exec(html) ?? /<meta\s+charset=[^>]*>/i.exec(html);
  return at ? html.slice(0, at.index + at[0].length) + meta + html.slice(at.index + at[0].length) : html;
}

/** Astro integration: runs last, over the finished pages. The chart library's own frame is left alone. */
export default function pageCsp() {
  return {
    name: 'aretia-page-csp',
    hooks: {
      'astro:build:done': ({ dir }) => {
        const root = dir instanceof URL ? fileURLToPath(dir) : String(dir);
        const walk = (d) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) {
              if (e.name !== 'charting_library') walk(p);
            } else if (e.name.endsWith('.html')) fs.writeFileSync(p, lockPage(fs.readFileSync(p, 'utf8')));
          }
        };
        walk(root);
      },
    },
  };
}
