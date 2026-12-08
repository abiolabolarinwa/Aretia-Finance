// Lets Node run the site's TypeScript sources directly: an import of './x.js' that does not exist resolves to './x.ts'.
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync } from 'node:fs'; import { fileURLToPath } from 'node:url';
export async function resolve(spec, ctx, next) {
  if (spec.endsWith('.js') && ctx.parentURL && ctx.parentURL.startsWith('file:')) {
    const u = new URL(spec.slice(0, -3) + '.ts', ctx.parentURL);
    if (!existsSync(fileURLToPath(new URL(spec, ctx.parentURL))) && existsSync(fileURLToPath(u))) return next(u.href, ctx);
  }
  return next(spec, ctx);
}`));
