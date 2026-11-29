import process from 'node:process';

// Vercel's "Ignored Build Step": exit 0 skips the deployment, exit 1 builds it. Only production (the main branch) is
// deployed: previews of pull requests cost build minutes and are protected anyway, and every pull request is already
// checked by CI and by Cloudflare's own preview of the site.
const env = process.env.VERCEL_ENV;
if (env === 'production') {
  console.log('Production: building.');
  process.exit(1);
}
console.log(`Skipping the ${env ?? 'unknown'} deployment: only production is deployed on Vercel.`);
process.exit(0);
