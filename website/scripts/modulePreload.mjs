/**
 * Module preload (2026-12-20, "make the app very fast"): Astro emits a page's scripts as <script type="module" src>, and the browser only
 * finds the files those scripts import once each one has arrived and been read, so the wallet's code came in three waves (about 2 s on
 * a phone). After the build, every page gets a <link rel="modulepreload"> for each file its scripts import without waiting (static
 * imports, followed all the way down), so all of them are fetched at once. Imports made later on demand (import()) are left alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The files a built module imports at load time: `import"./x.js"`, `import{a}from"./x.js"`, `export*from"./x.js"`. Not `import("./x.js")`. Pure. */
export function staticImports(code) {
  const out = new Set();
  const re = /(?:^|[;\s}])(?:import|export)\s*(?:[\w*${}\s,]+?\s*from\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g;
  for (let m; (m = re.exec(code)); ) out.add(m[1]);
  return [...out];
}

/** Every file reachable by static imports from `entries` (site paths such as /_astro/a.js), the entries themselves left out. */
export function preloadList(entries, read) {
  const seen = new Set(entries);
  const order = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.shift();
    const code = read(file);
    if (code === null) continue;
    for (const rel of staticImports(code)) {
      const abs = path.posix.normalize(path.posix.join(path.posix.dirname(file), rel));
      if (seen.has(abs)) continue;
      seen.add(abs);
      order.push(abs);
      queue.push(abs);
    }
  }
  return order;
}

/** Adds the preload links to one page's HTML, just before </head>. Pages without module scripts are returned as they are. Pure. */
export function addPreloads(html, read) {
  const entries = [...html.matchAll(/<script[^>]*type="module"[^>]*src="(\/_astro\/[^"]+\.js)"/g)].map((m) => m[1]);
  if (entries.length === 0) return html;
  const already = new Set([...html.matchAll(/rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]));
  // The page's own entry scripts are asked for first and at high priority (owner 2026-12-25): they used to start only after the files
  // they import, about a second late.
  const first = entries.filter((f) => !already.has(f)).map((f) => `<link rel="modulepreload" href="${f}" fetchpriority="high">`);
  const links = first
    .concat(
      preloadList(entries, read)
        .filter((f) => !already.has(f))
        .map((f) => `<link rel="modulepreload" href="${f}">`),
    )
    .join('');
  return links && html.includes('</head>') ? html.replace('</head>', () => `${links}</head>`) : html;
}

/** Astro integration: runs over the built pages. */
export default function modulePreload() {
  return {
    name: 'aretia-module-preload',
    hooks: {
      'astro:build:done': ({ dir }) => {
        const root = dir instanceof URL ? fileURLToPath(dir) : String(dir);
        const cache = new Map();
        const read = (site) => {
          if (!cache.has(site)) {
            const file = path.join(root, decodeURIComponent(site));
            cache.set(site, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
          }
          return cache.get(site);
        };
        const walk = (d) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.html')) {
              const html = fs.readFileSync(p, 'utf8');
              const next = addPreloads(html, read);
              if (next !== html) fs.writeFileSync(p, next);
            }
          }
        };
        walk(root);
      },
    },
  };
}
