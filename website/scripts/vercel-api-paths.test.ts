import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module script without types
import { needsApiBuild } from './vercel-api-paths.mjs';

describe('which changes need a Vercel (API) build', () => {
  it('builds for the API and the shared code it imports', () => {
    for (const p of ['api/mi-run.ts', 'src/swings/perps/cctp.ts', 'src/game/panel.ts', 'src/lib/verifiedBadge.ts', 'src/scripts/walletCurveCore.ts', 'src/scripts/walletTools.ts', 'package.json', 'package-lock.json', 'vercel.json', 'scripts/vercel-api-only.mjs']) {
      expect(needsApiBuild(p), p).toBe(true);
    }
  });
  it('skips screens, styles, pictures, tests and notes (the site is on Cloudflare)', () => {
    for (const p of ['src/pages/wallet/index.astro', 'src/scripts/walletSwings.ts', 'src/scripts/walletPerpsFunds.ts', 'public/assets/wallet/metamask.svg', 'src/styles/tokens.css', 'src/swings/perps/cctp.test.ts', 'docs/notes.md', 'README.md']) {
      expect(needsApiBuild(p), p).toBe(false);
    }
  });
});
