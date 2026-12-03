import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { needsApiBuild } from './vercel-api-paths.mjs';

// Vercel's "Ignored Build Step": exit 0 skips the deployment, exit 1 builds it.
// - Previews are never built (they cost build minutes; pull requests are checked by CI and by Cloudflare's preview of the site).
// - Production is built only when the change touches something the API is made of (api/, the shared code it imports, the packages
//   or the Vercel settings). Vercel serves only the API; the app's screens are built and served by Cloudflare, so a screens-only
//   merge does not need a Vercel build (each one cost about 45 minutes of build CPU).
// - If the change cannot be read (first deploy, shallow history), production builds, to be safe.
const env = process.env.VERCEL_ENV;
if (env !== 'production') {
  console.log(`Skipping the ${env ?? 'unknown'} deployment: only production is deployed on Vercel.`);
  process.exit(0);
}

const prev = process.env.VERCEL_GIT_PREVIOUS_SHA;
let files = null;
if (prev && /^[0-9a-f]{7,40}$/i.test(prev)) {
  try {
    files = execFileSync('git', ['diff', '--name-only', '--relative', prev, 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    files = null;
  }
}
if (files === null) {
  console.log('Production: the previous deployment cannot be compared, so building.');
  process.exit(1);
}
const hit = files.find(needsApiBuild);
if (hit) {
  console.log(`Production: building (the API is affected, e.g. ${hit}).`);
  process.exit(1);
}
console.log(`Production: skipping. ${files.length} changed file(s), none part of the API (the site itself is on Cloudflare).`);
process.exit(0);
