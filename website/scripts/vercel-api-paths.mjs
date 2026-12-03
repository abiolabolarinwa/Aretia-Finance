/**
 * Which changed files (paths relative to website/) mean the API on Vercel must be rebuilt. The API is api/ plus what it imports:
 * src/swings, src/game, src/lib, and a few shared files in src/scripts (the pool, curve and launch cores and walletTools, checked
 * 2026-12-03 with `git grep "from '../" -- api`). Tests and notes never need a build. When unsure, a path counts as API.
 */
const API_PATHS = [/^api\//, /^src\/swings\//, /^src\/game\//, /^src\/lib\//, /^src\/scripts\/[A-Za-z]*Core\.(ts|js)$/, /^src\/scripts\/walletTools\.(ts|js)$/, /^package(-lock)?\.json$/, /^vercel\.json$/, /^tsconfig[^/]*\.json$/, /^scripts\/vercel-/];
const NEVER = [/\.test\.(ts|js|mjs)$/, /\.md$/, /^docs\//];

/** True when `path` is part of what Vercel builds (the API). Pure. */
export function needsApiBuild(path) {
  if (NEVER.some((r) => r.test(path))) return false;
  return API_PATHS.some((r) => r.test(path));
}
