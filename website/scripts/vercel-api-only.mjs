// Vercel serves only the API now (the website is built and served by Cloudflare Pages). The functions in api/ are built by
// Vercel on their own, so the site build (Astro and the charting library, minutes of build time each deploy) is not needed
// here. This writes the one small page Vercel expects in the output folder.
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', '<!doctype html><meta charset="utf-8"><title>Aretia API</title><p>This address serves the Aretia API only. The website is at <a href="https://aretiafinance.org">aretiafinance.org</a>.</p>\n');
console.log('API-only deployment: wrote dist/index.html');
