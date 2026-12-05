/**
 * GET /api/swings-discover: runs the token-discovery workers once. Protected by CRON_SECRET
 * (the scheduled jobs send it as a bearer token). See _swingsTokens.ts.
 */
import { handleDiscover } from './_swingsTokens.js';
import { requestOrigin } from './_rpcProxy.js';

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): void;
  send(body: string): void;
}

const one = (v: string | string[] | undefined): string | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export default async function handler(req: Req, res: Res): Promise<void> {
  const out = await handleDiscover({
    method: req.method ?? 'GET',
    origin: requestOrigin(req.headers),
    authorization: one(req.headers.authorization),
    ip: 'cron',
    query: { chain: one(req.query?.chain) ?? undefined, stage: one(req.query?.stage) ?? undefined },
    env: process.env,
    fetchImpl: fetch,
    now: Date.now(),
  });
  for (const [name, value] of Object.entries(out.headers)) res.setHeader(name, value);
  res.status(out.status).send(out.body);
}
