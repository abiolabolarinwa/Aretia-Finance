/**
 * One function behind sixteen public paths, because the Hobby plan allows at most twelve serverless functions:
 *   /api/swings-candles  price history candles        (GET)
 *   /api/swings-ohlcv    candles for the TradingView chart, shared and cached (GET)
 *   /api/swings-trades   recent trades of a pool for the Transactions table, shared and cached (GET)
 *   /api/swings-pools    Solana pools of a token      (GET)
 *   /api/swings-market   the shared Marketplace lists (GET)
 *   /api/swings-account  favourites and saved swaps   (POST)
 *   /api/swings-referrals referral credits and a referrer's own numbers (POST)
 *   /api/swings-notify   alerts to a phone: app and browser push (GET, POST)
 *   /api/swings-alerts-run the scheduled alert check   (GET, with the cron secret)
 *   /api/launchbox       Launch Box: tokens made through Aretia Launch, with market data (GET)
 *   /api/launchbox-run   the Launch Box indexer (GET, with the cron secret)
 *   /api/swings-upload   a one-use upload link for a token's picture or details file, for a signed-in wallet (POST)
 *   /api/swings-meta     the picture, description and links of tokens made through Aretia Launch (GET)
 *   /api/swings-profiles free token profiles: read (GET), a creator's check and submit, the owner's review (POST)
 *   /api/v1/...          the Market Indexer's public read API: new pairs, trending, pools, tokens, trades, candles (GET)
 *   /api/mi-run          the Market Indexer's scheduled run (GET, with the cron secret)
 *   /api/swings-mi-admin Market Indexer owner controls with an audit log (POST; 404 for anyone but ADMIN_WALLETS)
 *   /api/swings-beacon   anonymous visit and outcome counters (POST)
 *   /api/swings-admin    the owner's private numbers (POST; 404 for anyone but the wallets in ADMIN_WALLETS)
 *   /api/owner-convert   prepares a fee-wallet swap to USDC/USDT for the owner to sign (POST; 404 for anyone but ADMIN_WALLETS)
 * The Cloudflare forwarder (api/_cfLocal.ts) sends each path here with `?route=`. The handlers themselves live in the _swings*.ts files.
 */
import { handleAdmin, handleBeacon } from './_adminStats.js';
import { handleOwnerConvert } from './_ownerConvert.js';
import { handleAccount } from './_swingsAccount.js';
import { boundDb } from './_boundDb.js';
import { handleAlertsRun, handleNotify } from './_swingsNotify.js';
import { handleCandles } from './_swingsCandles.js';
import { handleMeta, handleUpload } from './_swingsUpload.js';
import { handleProfiles } from './_tokenProfiles.js';
import { handleChecks } from './_tokenChecks.js';
import { handleTransak } from './_transak.js';
import { handleCardBuy } from './_cardBuy.js';
import { handleArcOnramp } from './_arcOnramp.js';
import { handleReferrals } from './_swingsReferrals.js';
import { handleLaunchbox, handleLaunchboxRun } from './_launchbox.js';
import { handleMarket } from './_swingsMarket.js';
import { handleMi, handleMiAdmin, handleMiRun } from './_marketIndexer.js';
import { handleOhlcv } from './_swingsOhlcv.js';
import { handleTrades } from './_swingsTrades.js';
import { handlePools } from './_swingsPools.js';
import { handlePoolFind } from './_swingsPoolFind.js';
import { requestOrigin } from './_rpcProxy.js';
import { clientIp } from './_clientIp.js';

interface Req {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): void;
  send(body: string): void;
}

const one = (v: string | string[] | undefined): string | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export default async function handler(req: Req, res: Res): Promise<void> {
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query ?? {})) query[k] = one(v) ?? undefined;
  const route = query.route;
  delete query.route;
  const common = {
    method: req.method ?? 'GET',
    origin: requestOrigin(req.headers),
    authorization: one(req.headers.authorization),
    ip: clientIp(req.headers),
    env: process.env,
    fetchImpl: fetch,
    now: Date.now(),
  };
  let out: { status: number; body: string; headers: Record<string, string> };
  // Card buying reads the body as it came (it checks the JSON itself).
  const rawBody = typeof req.body === 'string' ? req.body : req.body === undefined ? '' : JSON.stringify(req.body);
  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  if (route === 'account') out = await handleAccount({ ...common, body, db: boundDb() });
  else if (route === 'referrals') out = await handleReferrals({ ...common, body });
  else if (route === 'notify') out = await handleNotify({ ...common, query, body, inboxSecret: one(req.headers['x-inbox-secret']), userAgent: one(req.headers['user-agent']), country: one(req.headers['cf-ipcountry']) });
  else if (route === 'alerts-run') out = await handleAlertsRun({ ...common, query, body });
  else if (route === 'candles') out = await handleCandles({ ...common, query });
  else if (route === 'pools') out = await handlePools({ ...common, query });
  else if (route === 'poolfind') out = await handlePoolFind({ ...common, query });
  else if (route === 'market') out = await handleMarket({ ...common, query });
  else if (route === 'ohlcv') out = await handleOhlcv({ ...common, query });
  else if (route === 'trades') out = await handleTrades({ ...common, query });
  else if (route === 'beacon') out = await handleBeacon({ ...common, body, country: one(req.headers['cf-ipcountry']) });
  else if (route === 'admin') out = await handleAdmin({ ...common, body });
  else if (route === 'owner-convert') out = await handleOwnerConvert({ ...common, body });
  else if (route === 'upload') out = await handleUpload({ ...common, query, body });
  else if (route === 'meta') out = await handleMeta({ ...common, query, body });
  else if (route === 'profiles') out = await handleProfiles({ ...common, query, body });
  else if (route === 'checks') out = await handleChecks({ ...common, body });
  else if (route === 'transak') out = await handleTransak({ ...common, body });
  else if (route === 'card-buy') out = await handleCardBuy({ method: common.method, origin: common.origin, ip: common.ip, contentType: one(req.headers['content-type']), body: rawBody, env: common.env, fetchImpl: common.fetchImpl, now: common.now });
  else if (route === 'arc-onramp') out = await handleArcOnramp({ method: common.method, origin: common.origin, ip: common.ip, contentType: one(req.headers['content-type']), body: rawBody, env: common.env, fetchImpl: common.fetchImpl, now: common.now });
  else if (route === 'mi') out = await handleMi({ ...common, query, body });
  else if (route === 'mi-run') out = await handleMiRun({ ...common, query });
  else if (route === 'mi-admin') out = await handleMiAdmin({ ...common, body });
  else if (route === 'launchbox') out = await handleLaunchbox(common);
  else if (route === 'launchbox-run') out = await handleLaunchboxRun(common);
  else out = { status: 404, body: '{"error":"not-found"}', headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } };
  for (const [name, value] of Object.entries(out.headers)) res.setHeader(name, value);
  // The forwarder's edge cache reads the shared lifetime from this header.
  const shared = /s-maxage=(\d+)/.exec(out.headers['cache-control'] ?? '')?.[1];
  if (shared) res.setHeader('x-aretia-edge-ttl', shared);
  res.status(out.status).send(out.body);
}
