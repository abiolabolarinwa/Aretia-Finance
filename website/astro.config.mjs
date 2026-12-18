import { defineConfig } from 'astro/config';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
/**
 * Private mode's Railgun engine (src/private/engine.ts) is written for Node and imports Node's crypto and stream. In the
 * browser build, and only for imports made from inside Railgun's packages and their helpers, those resolve to the browser
 * versions Railgun itself ships with (crypto-browserify, stream-browserify). Nothing else on the site is affected.
 */
const NODE_SHIMS = { crypto: 'crypto-browserify', stream: 'stream-browserify', util: 'util/', events: 'events/', assert: 'assert/' };
const railgunNodeShims = {
  name: 'aretia-railgun-node-shims',
  enforce: 'pre',
  resolveId(id, importer, opts) {
    if (opts?.ssr || !importer || !(id in NODE_SHIMS)) return null;
    if (!/node_modules[\\/](@railgun-community|cipher-base|create-hash|create-hmac|pbkdf2|browserify-|hash-base|level-js)/.test(importer)) return null;
    return require.resolve(NODE_SHIMS[id], { paths: [importer] });
  },
};

export default defineConfig({
  site: 'https://aretiafinance.com',
  // Emit /features.html rather than /features/index.html so Cloudflare's
  // cleanUrls serves /features, matching the existing static pages in public/.
  build: { format: 'file' },
  trailingSlash: 'never',
  // Pages load before the click: a link's page is fetched when the pointer rests on it or it is tapped.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  // The same shims for the dev server's pre-bundled packages.
  vite: { plugins: [railgunNodeShims], optimizeDeps: { rolldownOptions: { plugins: [{ ...railgunNodeShims, enforce: undefined }] } } },
});
