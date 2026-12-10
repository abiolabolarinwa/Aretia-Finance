/**
 * Cloudflare Pages Function for /api/card-icon?u=<image url>: a token's logo, fetched here and served from Aretia's own address, so the
 * share card can draw it on a canvas and still save the picture (a browser refuses to export a canvas holding a picture from a host that
 * does not allow it). More specific than the catch-all in [[path]].ts.
 *
 * Only pictures: https addresses on a named host (no bare IP addresses or local names), an image content type, at most 2 MB. Kept a day.
 */

import { iconUrlAllowed } from '../../api/_cardIcon';

const MAX_BYTES = 2 * 1024 * 1024;

const fail = (status: number): Response => new Response(null, { status, headers: { 'cache-control': 'public, max-age=300' } });

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const target = iconUrlAllowed(new URL(context.request.url).searchParams.get('u'));
  if (!target) return fail(400);
  let res: Response;
  try {
    res = await fetch(target.toString(), { headers: { accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(8000), cf: { cacheTtl: 86_400, cacheEverything: true } } as RequestInit);
  } catch {
    return fail(502);
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !/^image\/(png|jpe?g|gif|webp|avif|svg\+xml)/i.test(type)) return fail(502);
  // Refuse a declared oversize picture before reading it, so a huge file is never pulled into memory.
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return fail(413);
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return fail(413);
  return new Response(body, {
    headers: {
      'content-type': type,
      'cache-control': 'public, max-age=86400',
      // SVG could carry script: never run it as a page.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'x-content-type-options': 'nosniff',
    },
  });
}
