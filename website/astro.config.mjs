import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://aretiafinance.com',
  // Emit /features.html rather than /features/index.html so Cloudflare's
  // cleanUrls serves /features, matching the existing static pages in public/.
  build: { format: 'file' },
  trailingSlash: 'never',
  // Pages load before the click: a link's page is fetched when the pointer rests on it or it is tapped.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
});
