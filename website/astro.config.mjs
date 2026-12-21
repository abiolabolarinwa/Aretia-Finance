import { defineConfig } from 'astro/config';
import modulePreload from './scripts/modulePreload.mjs';
import pageCsp from './scripts/pageCsp.mjs';

export default defineConfig({
  site: 'https://aretiafinance.com',
  // Emit /features.html rather than /features/index.html so Cloudflare's
  // cleanUrls serves /features, matching the existing static pages in public/.
  build: { format: 'file' },
  trailingSlash: 'never',
  // Pages load before the click: a link's page is fetched when the pointer rests on it or it is tapped.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  // Every file a page's scripts import is fetched at once, not in waves (scripts/modulePreload.mjs).
  // Then every page is locked to its own scripts (scripts/pageCsp.mjs); last, so it sees the finished page.
  integrations: [modulePreload(), pageCsp()],
});
