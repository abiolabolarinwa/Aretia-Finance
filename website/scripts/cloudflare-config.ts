/**
 * Builds public/_headers and public/_redirects (what Cloudflare Pages reads) from site-routes.json, the one place the site's redirects,
 * page routes and security headers are written. Run `node scripts/cloudflare-config.ts`; a test fails if they drift.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

interface SiteRoutes {
  redirects: { source: string; destination: string; permanent: boolean }[];
  rewrites?: { source: string; destination: string }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

export function cloudflareFiles(site: SiteRoutes): { headers: string; redirects: string } {
  // Page rewrites (a URL that serves another page, status 200) go after the redirects, so a redirect for the same path still wins.
  const pageRewrites = (site.rewrites ?? []).filter((r) => !r.source.startsWith('/api/')).map((r) => `${r.source} ${r.destination} 200`);
  const redirects = [...site.redirects.map((r) => `${r.source} ${r.destination} ${r.permanent ? 301 : 302}`), ...pageRewrites].join('\n') + '\n';
  const headers =
    site.headers
      .map((h) => `${h.source.replace(/\(\.\*\)$/, '*')}\n${h.headers.map((x) => `  ${x.key}: ${x.value}`).join('\n')}`)
      .join('\n\n') + '\n';
  return { headers, redirects };
}

const url = (p: string) => new URL(p, import.meta.url);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = cloudflareFiles(JSON.parse(readFileSync(url('../site-routes.json'), 'utf8')));
  writeFileSync(url('../public/_headers'), out.headers);
  writeFileSync(url('../public/_redirects'), out.redirects);
  console.log('wrote public/_headers and public/_redirects');
}
