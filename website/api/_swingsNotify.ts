/**
 * Alerts that reach a phone while the page is closed: browser (web push) and phone app notifications.
 *
 *   POST /api/swings-notify   { op: 'config' }                               what is set up on this server (no sign-in)
 *                             { op: 'status' }                               the person's linked channels and settings
 *                             { op: 'push-subscribe', endpoint }             remember this browser for push
 *                             { op: 'fcm-subscribe', token }                 remember this phone (the Android/iPhone app, Firebase)
 *                             { op: 'device-subscribe', token, favourites, perps? } a phone with the app and no wallet (no sign-in: its token is its key)
 *                             { op: 'device-unsubscribe', token }            stop that phone's alerts
 *                             { op: 'signin-seen' | 'signin-out', access, ... }  "New device signed in" (_signinAlerts.ts; Privy's own proof)
 *                             { op: 'unlink', id }                           remove one channel
 *                             { op: 'prefs', movePct, enabled, favourites?, bought? }
 *                                                                            how big a move to report, on/off, and which tokens: favourites,
 *                                                                            and tokens this wallet bought (its saved swaps, user_trades)
 *                             { op: 'orders', orders: [...] }                copy the browser's price orders so the server watches them
 *                             { op: 'market-prefs', launchChains, launchMinLiqUsd, bigBuyUsd, liqDropPct }
 *                                                                            new launches, large buys and liquidity alerts (see notify/market.ts)
 *                             { op: 'test' }                                 send a test message to every channel
 *   GET  /api/swings-notify?inbox=<id>  (X-Inbox-Secret: <secret>)            a browser collects its waiting messages
 *                                                                            (the old ?s=<secret> is still read, for workers not yet updated)
 *   GET  /api/swings-alerts-run                                              the scheduled check (Authorization: Bearer CRON_SECRET)
 *
 * Everything but `config` and the inbox needs the same wallet sign-in the favourites use, and only touches that
 * wallet's rows. Nothing here can move funds. A message only ever carries a title, some numbers and a link to the site.
 */
import { supabaseBase } from '../src/swings/tokens/supabaseAuth.js';
import { isOriginAllowed, overLimit } from './_rpcProxy.js';
import { sessionOwner, sessionSecret } from './_swingsAuth.js';
import { bearerMatches, sameSecret } from './_secrets.js';
import { overBudget } from './_limits.js';
import { rest, type Rest } from './_swingsAccount.js';
import { EVM_NATIVE_ADDRESS, isChainId, type ChainId } from '../src/swings/core/types.js';
import { normalizeTokenRef } from '../src/swings/core/token.js';
import { cleanLogo, cleanText } from '../src/swings/tokens/registry.js';
import { rowsFromFavourites } from '../src/swings/market/registryRows.js';
import { watchKey, PCT_CHOICES } from '../src/swings/account/priceAlerts.js';
import type { PriceOrder } from '../src/swings/account/priceOrders.js';
import { notificationImage, planForOwner, type PlannedMessage, type WatchedFavourite } from '../src/swings/notify/plan.js';
import { sendPush, validPushEndpoint, type VapidKeys } from '../src/swings/notify/vapid.js';
import { parseServiceAccount, sendFcm, validFcmToken } from '../src/swings/notify/fcm.js';
import type { TokensEnv, TokensOutput } from './_swingsTokens.js';
import { cleanMarketPrefs, MARKET_PREFS_OFF, type MarketPrefs } from '../src/swings/notify/market.js';
import { deviceOwner, DEVICE_COINS, isDeviceOwner, MAX_DEVICE_FAVOURITES } from '../src/swings/notify/device.js';
import { cleanPerpAddress, isPerpKey, runLiqAlerts, setPerpWatch } from './_swingsLiqAlerts.js';
import { handleSignin } from './_signinAlerts.js';
import { runMarketAlerts, type MarketAlertsEnv } from './_swingsMarketAlerts.js';

export interface NotifyEnv extends TokensEnv, MarketAlertsEnv {
  SWINGS_SESSION_SECRET?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** The Firebase service account key (JSON), for notifications to the app on a phone. */
  FCM_SERVICE_ACCOUNT?: string;
  /** Which Privy app signs people in with email and Google (public). */
  PRIVY_APP_ID?: string;
  PUBLIC_PRIVY_APP_ID?: string;
  /** The site's address, for links in messages. */
  SITE_ORIGIN?: string;
}

export interface NotifyInput {
  method: string;
  origin: string | null;
  authorization: string | null;
  ip: string;
  query: Record<string, string | undefined>;
  body: unknown;
  env: NotifyEnv;
  fetchImpl: typeof fetch;
  now: number;
  /** The browser inbox's `X-Inbox-Secret` header. */
  inboxSecret?: string | null;
  userAgent?: string | null;
  /** The caller's country, from Cloudflare. */
  country?: string | null;
}

const MAX_CHANNELS = 6;
const MAX_ORDERS = 20;
/** Test messages one owner may ask for per ten minutes. */
const TESTS_PER_10_MIN = 3;
/** Favourites per owner the alert job watches (the most recently added). Price orders are always watched. */
export const MAX_WATCHED_PER_OWNER = 50;
/** Tokens a wallet bought (its most recent saved swaps) that the alert job watches as well. */
export const MAX_BOUGHT_PER_OWNER = 20;
/** Coins and dollar tokens are what a swap pays with, not what someone wants to follow. */
const NOT_FOLLOWED = new Set(['USDC', 'USDT', 'USDG', 'DAI', 'USDS', 'FDUSD', 'PYUSD', 'SOL', 'WSOL', 'ETH', 'WETH', 'BNB', 'WBNB', 'POL', 'MATIC', 'WPOL']);
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

/**
 * The tokens a wallet bought through Aretia, newest first, from its saved swaps (only those it chose to save to its wallet): confirmed
 * swaps only, one entry per token, without coins and dollar tokens. Pure.
 */
export function boughtTokens(rows: readonly { data: unknown }[], max = MAX_BOUGHT_PER_OWNER): WatchedFavourite[] {
  const out = new Map<string, WatchedFavourite>();
  for (const r of rows) {
    const d = obj(r.data);
    if (d.status !== 'confirmed' || typeof d.chain !== 'string' || !isChainId(d.chain)) continue;
    const symbol = cleanText(d.toSymbol, 24);
    if (!symbol || NOT_FOLLOWED.has(symbol.toUpperCase())) continue;
    const ref = normalizeTokenRef(d.chain, typeof d.toAddress === 'string' ? d.toAddress : '');
    if (!ref || ref.address === WRAPPED_SOL || ref.address.toLowerCase() === EVM_NATIVE_ADDRESS.toLowerCase()) continue;
    const k = watchKey(d.chain, ref.address);
    if (!out.has(k)) out.set(k, { chain: d.chain, address: ref.address, symbol, icon: null, bought: true });
    if (out.size >= max) break;
  }
  return [...out.values()];
}
/** Tokens priced per alert run, shared fairly between owners. */
export const PRICE_BUDGET = 400;
/** Channels read per page, and pages per run. */
const CHANNEL_PAGE = 1000;
const MAX_CHANNEL_PAGES = 30;
/** Owners read per batch of favourites: MAX_FAVOURITES (500) each, so a batch always fits in one 5000-row answer. */
const OWNER_BATCH = 10;
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const json = (status: number, data: unknown, headers: Record<string, string>): TokensOutput => ({ status, body: JSON.stringify(data), headers: { ...headers, 'content-type': 'application/json' } });
const randomHex = (bytes: number): string => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const inList = (values: readonly string[]): string => `in.(${values.map((v) => `"${v.replace(/"/g, '')}"`).join(',')})`;

const vapidFrom = (env: NotifyEnv): VapidKeys | null => {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  return publicKey && privateKey ? { publicKey, privateKey, subject: env.VAPID_SUBJECT?.trim() || 'mailto:support@aretiafinance.org' } : null;
};

interface Channel {
  id: number;
  owner: string;
  kind: 'webpush' | 'fcm';
  ref: string;
  secret: string | null;
  created_at?: number;
}

/**
 * Sends one message to one channel. Phone app: a Firebase notification. Browser: the message is put in that browser's inbox and the
 * browser is woken with an empty push; it collects the text itself. An app that was removed, or a browser that has gone,
 * is removed so it is not tried again. Returns whether it was handed over.
 */
export async function deliver(env: NotifyEnv, fetchImpl: typeof fetch, db: Rest, ch: Channel, m: PlannedMessage, now: number, why?: (reason: string) => void): Promise<boolean> {
  // Telegram was removed (Dec 2026); a row left from it is skipped.
  if ((ch.kind as string) !== 'webpush' && ch.kind !== 'fcm') {
    why?.('old channel');
    return false;
  }
  try {
    if (ch.kind === 'fcm') {
      const sa = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
      if (!sa) {
        why?.('firebase not set up');
        return false;
      }
      const status = await sendFcm(fetchImpl, sa, ch.ref, { title: m.title, body: m.body, url: m.url, image: m.image ?? null, urgent: m.kind === 'liquidation' }, now, why);
      // The app was removed, or the phone's registration changed: forget it.
      if (status === 404) {
        await db.call(`notify_channels?id=eq.${ch.id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
        if (isDeviceOwner(ch.owner)) await forgetDevice(db, ch.owner);
        return false;
      }
      if (status < 200 || status >= 300) return false;
    } else {
      const keys = vapidFrom(env);
      if (!keys) return false;
      // An address stored before push services were checked, and not on one, is removed rather than contacted.
      if (!validPushEndpoint(ch.ref)) {
        await db.call(`notify_channels?id=eq.${ch.id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
        return false;
      }
      const row = { channel_id: ch.id, title: m.title, body: m.body, url: m.url, created_at: now };
      const image = notificationImage(m.image);
      // The picture column comes with migration 0033; until the server has it, the message is kept without one.
      if (image) await db.call('notify_inbox', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ ...row, image }) }).catch(() => db.call('notify_inbox', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify(row) }));
      else await db.call('notify_inbox', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify(row) });
      const status = await sendPush(fetchImpl, keys, ch.ref, now);
      if (status < 200 || status >= 300) why?.(`browser push ${status}`);
      if (status === 404 || status === 410) {
        await db.call(`notify_channels?id=eq.${ch.id}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
        return false;
      }
      if (status < 200 || status >= 300) return false;
    }
    await db.call(`notify_channels?id=eq.${ch.id}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ last_ok_at: now }) });
    return true;
  } catch {
    why?.(`${ch.kind} error`);
    return false;
  }
}

/** Removes what was kept for a phone without a wallet: its watchlist copy, price baselines and channel. */
async function forgetDevice(db: Rest, owner: string): Promise<void> {
  const q = encodeURIComponent(owner);
  for (const table of ['notify_channels', 'user_favourites', 'notify_state', 'notify_market_sent']) await db.call(`${table}?owner=eq.${q}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
}

/** A phone's watchlist as the app sends it, checked token by token. Pure. */
export function cleanDeviceFavourites(v: unknown): { chain: ChainId; address: string; symbol: string }[] {
  const out = new Map<string, { chain: ChainId; address: string; symbol: string }>();
  for (const x of Array.isArray(v) ? v.slice(0, MAX_DEVICE_FAVOURITES) : []) {
    const o = obj(x);
    const chain = typeof o.chain === 'string' && isChainId(o.chain) ? o.chain : null;
    const ref = chain ? normalizeTokenRef(chain, typeof o.address === 'string' ? o.address : '') : null;
    const symbol = cleanText(o.symbol, 24);
    if (chain && ref && symbol) out.set(watchKey(chain, ref.address), { chain, address: ref.address, symbol });
  }
  return [...out.values()];
}

/** Turns alerts on or off for a phone that has the app but no wallet signed in. The phone's own Firebase token is the only credential. */
async function handleDevice(input: NotifyInput, db: Rest, body: Record<string, unknown>, headers: Record<string, string>): Promise<TokensOutput> {
  const sa = parseServiceAccount(input.env.FCM_SERVICE_ACCOUNT);
  if (!sa) return json(503, { error: 'not-configured', message: 'Phone alerts are not set up on this server yet.' }, headers);
  const token = body.token;
  if (!validFcmToken(token)) return json(400, { error: 'bad-request' }, headers);
  const owner = await deviceOwner(token);
  const q = encodeURIComponent(owner);
  if (body.op === 'device-unsubscribe') {
    await forgetDevice(db, owner);
    return json(200, { ok: true }, headers);
  }
  const rows = (await db.call(`notify_channels?kind=eq.fcm&ref=eq.${encodeURIComponent(token)}&select=id,owner`)) as { id: number; owner: string }[];
  // The perps account to warn about: an address, null for none any more, or left out by an app page that does not send it yet.
  const watchPerps = async (o: string): Promise<void> => {
    const address = cleanPerpAddress(body.perps);
    if (address || body.perps === null) await setPerpWatch(db, o, address, input.now);
  };
  const wallet = rows.find((r) => !isDeviceOwner(r.owner));
  if (wallet) {
    // Linked to a wallet: its alerts follow that wallet, and nothing is sent twice.
    if (rows.some((r) => isDeviceOwner(r.owner))) await forgetDevice(db, owner);
    await watchPerps(wallet.owner);
    return json(200, { linked: true }, headers);
  }
  let id = rows[0]?.id;
  if (id === undefined) {
    // Firebase is asked whether the token is a real phone of this app before it is kept, so made-up tokens cannot fill the table.
    const status = await sendFcm(input.fetchImpl, sa, token, { title: 'Aretia', body: 'Check', url: '/wallet' }, input.now, undefined, true);
    if (status === 404 || status === 400) return json(400, { error: 'bad-token' }, headers);
    if (status < 200 || status >= 300) return json(502, { error: 'firebase', message: 'Phone alerts could not be turned on. Try again in a moment.' }, headers);
    const made = (await db.call('notify_channels?select=id&on_conflict=owner,kind,ref', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ owner, kind: 'fcm', ref: token, created_at: input.now }) })) as { id: number }[];
    id = made[0]?.id;
  }
  const favs = cleanDeviceFavourites(body.favourites);
  await db.call(`user_favourites?owner=eq.${q}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  if (favs.length > 0) await db.call('user_favourites?on_conflict=owner,chain,address', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(favs.map((f) => ({ owner, chain: f.chain, address: f.address, symbol: f.symbol, name: '', icon: null, added_at: input.now }))) });
  await watchPerps(owner);
  return json(200, { id }, headers);
}

type PrefRow = { owner?: string; move_pct: number; enabled: boolean; favourites?: boolean; bought?: boolean };
/** Alert settings for the owners matched by `filter`, with the favourites/bought choices when the database has them (migration 0029). */
async function readPrefs(db: Rest, filter: string): Promise<PrefRow[]> {
  try {
    return (await db.call(`notify_prefs?${filter}&select=owner,move_pct,enabled,favourites,bought`)) as PrefRow[];
  } catch {
    return (await db.call(`notify_prefs?${filter}&select=owner,move_pct,enabled`)) as PrefRow[];
  }
}

/** A person's market alert settings; null when the server's database does not have them yet (migration 0026 not run). */
async function readMarketPrefs(db: Rest, q: string): Promise<MarketPrefs | null> {
  try {
    const rows = (await db.call(`notify_market_prefs?owner=eq.${q}&select=launch_chains,launch_min_liq,big_buy_usd,liq_drop_pct`)) as { launch_chains: string[] | null; launch_min_liq: number; big_buy_usd: number; liq_drop_pct: number }[];
    const r = rows[0];
    return r ? cleanMarketPrefs({ launchChains: r.launch_chains ?? [], launchMinLiqUsd: Number(r.launch_min_liq), bigBuyUsd: Number(r.big_buy_usd), liqDropPct: Number(r.liq_drop_pct) }) : MARKET_PREFS_OFF;
  } catch {
    return null;
  }
}

function database(env: NotifyEnv, fetchImpl: typeof fetch): { db: Rest; secret: string } | null {
  const url = supabaseBase(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? { db: rest(url, key, fetchImpl), secret: sessionSecret(env) ?? key } : null;
}

/** A price order as the page sends it, checked field by field. */
export function cleanOrder(v: unknown): { id: string; chain: ChainId; address: string; symbol: string; name: string; icon: string | null; side: 'buy' | 'sell'; targetUsd: number; createdAt: number } | null {
  const o = obj(v);
  const chain = typeof o.chain === 'string' && isChainId(o.chain) ? o.chain : null;
  const ref = chain ? normalizeTokenRef(chain, typeof o.address === 'string' ? o.address : '') : null;
  const id = typeof o.id === 'string' && o.id.length > 0 && o.id.length <= 80 ? cleanText(o.id, 80) : null;
  const symbol = cleanText(o.symbol, 24);
  const side = o.side === 'buy' || o.side === 'sell' ? o.side : null;
  const targetUsd = typeof o.targetUsd === 'number' && Number.isFinite(o.targetUsd) && o.targetUsd > 0 ? o.targetUsd : null;
  const createdAt = typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) && o.createdAt > 0 ? Math.floor(o.createdAt) : null;
  if (!chain || !ref || !id || !symbol || !side || targetUsd === null || createdAt === null) return null;
  return { id, chain, address: ref.address, symbol, name: cleanText(o.name, 64), icon: cleanLogo(o.icon), side, targetUsd, createdAt };
}

export async function handleNotify(input: NotifyInput): Promise<TokensOutput> {
  const headers: Record<string, string> = { vary: 'origin', 'cache-control': 'no-store' };
  const allowed = isOriginAllowed(input.origin, input.env);
  if (allowed) {
    headers['access-control-allow-origin'] = input.origin!;
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['access-control-allow-headers'] = 'content-type, authorization';
  }
  if (input.method === 'OPTIONS') return { status: allowed ? 204 : 403, body: '', headers };
  const base = database(input.env, input.fetchImpl);

  // A browser collecting what its push announced. The channel number and its secret are the only credentials.
  if (input.method === 'GET') {
    if (!base) return json(503, { error: 'not-configured' }, headers);
    const id = Number(input.query.inbox);
    const secret = input.inboxSecret ?? input.query.s ?? '';
    if (!Number.isInteger(id) || id < 1 || secret.length < 16 || secret.length > 80) return json(400, { error: 'bad-request' }, headers);
    if (overLimit(`inbox:${input.ip}`, input.now)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '30' });
    try {
      const ch = (await base.db.call(`notify_channels?id=eq.${id}&kind=eq.webpush&select=id,secret`)) as { id: number; secret: string | null }[];
      if (!ch[0] || !sameSecret(secret, ch[0].secret)) return json(404, { error: 'not-found' }, headers);
      const inbox = (cols: string): Promise<{ id: number; title: string; body: string; url: string; image?: string | null }[]> => base.db.call(`notify_inbox?channel_id=eq.${id}&select=${cols}&order=created_at.asc&limit=20`) as Promise<{ id: number; title: string; body: string; url: string; image?: string | null }[]>;
      // Without migration 0033 there is no picture column: read without it.
      const rows = await inbox('id,title,body,url,image').catch(() => inbox('id,title,body,url'));
      if (rows.length > 0) await base.db.call(`notify_inbox?id=in.(${rows.map((r) => Number(r.id)).join(',')})`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      return json(200, { messages: rows.map((r) => ({ title: r.title, body: r.body, url: r.url, image: notificationImage(r.image) })) }, headers);
    } catch {
      return json(502, { error: 'database' }, headers);
    }
  }
  if (input.method !== 'POST') return json(405, { error: 'method' }, { ...headers, allow: 'GET, POST, OPTIONS' });
  if (!allowed) return json(403, { error: 'origin' }, headers);
  const body = obj(input.body);
  const op = body.op;
  const vapid = vapidFrom(input.env);

  if (op === 'config') return json(200, { webpush: !!vapid, vapidPublicKey: vapid?.publicKey ?? null, app: !!parseServiceAccount(input.env.FCM_SERVICE_ACCOUNT) }, headers);

  if (!base) return json(503, { error: 'not-configured', message: 'Alerts to your phone are not set up on this server yet.' }, headers);
  if (overLimit(`notify:${input.ip}`, input.now)) return json(429, { error: 'rate-limit' }, { ...headers, 'retry-after': '60' });
  if (op === 'device-subscribe' || op === 'device-unsubscribe') {
    try {
      return await handleDevice(input, base.db, body, headers);
    } catch {
      return json(502, { error: 'database', message: 'Phone alerts could not be reached. Try again in a moment.' }, headers);
    }
  }
  if (op === 'signin-seen' || op === 'signin-out') {
    try {
      const out = await handleSignin({
        db: base.db,
        fetchImpl: input.fetchImpl,
        now: input.now,
        appId: input.env.PRIVY_APP_ID?.trim() || input.env.PUBLIC_PRIVY_APP_ID?.trim(),
        userAgent: input.userAgent,
        country: input.country,
        body,
        send: (ch, m) => deliver(input.env, input.fetchImpl, base.db, ch, m, input.now),
      });
      return json(out.status, out.data, headers);
    } catch {
      return json(502, { error: 'database' }, headers);
    }
  }
  let owner: string | null;
  try {
    owner = await sessionOwner(base.secret, input.authorization, input.now, base.db);
  } catch {
    return json(502, { error: 'database', message: 'Your alert settings could not be reached.' }, headers);
  }
  if (!owner) return json(401, { error: 'session', message: 'Sign in again to continue.' }, headers);
  const q = encodeURIComponent(owner);
  const { db } = base;

  try {
    const channels = async (): Promise<Channel[]> => (await db.call(`notify_channels?owner=eq.${q}&select=id,owner,kind,ref,secret,created_at&order=created_at.asc`)) as Channel[];

    if (op === 'status') {
      const [all, prefs, market] = await Promise.all([channels(), readPrefs(db, `owner=eq.${q}`), readMarketPrefs(db, q)]);
      const p = prefs[0];
      // Rows left from Telegram (removed Dec 2026) are not shown.
      const chs = all.filter((c) => c.kind === 'webpush' || c.kind === 'fcm');
      return json(200, { channels: chs.map((c) => ({ id: c.id, kind: c.kind, label: c.kind === 'fcm' ? 'This phone' : 'This browser', createdAt: Number(c.created_at ?? 0), secret: c.kind === 'webpush' ? c.secret : null })), prefs: { movePct: p?.move_pct ?? 5, enabled: p?.enabled ?? true, favourites: p?.favourites ?? true, bought: p?.bought ?? true }, market }, headers);
    }
    if (op === 'fcm-subscribe') {
      if (!parseServiceAccount(input.env.FCM_SERVICE_ACCOUNT)) return json(503, { error: 'not-configured', message: 'Phone alerts are not set up on this server yet.' }, headers);
      if (!validFcmToken(body.token)) return json(400, { error: 'bad-request' }, headers);
      // The phone's own alerts (no wallet) end here: from now on it follows this wallet, and nothing is sent twice.
      await forgetDevice(db, await deviceOwner(body.token)).catch(() => undefined);
      const existing = await channels();
      const same = existing.find((c) => c.kind === 'fcm' && c.ref === body.token);
      if (same) return json(200, { id: same.id }, headers);
      if (existing.length >= MAX_CHANNELS) return json(409, { error: 'limit', message: `You can link up to ${MAX_CHANNELS} places. Remove one first.` }, headers);
      try {
        const made = (await db.call('notify_channels?select=id', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ owner, kind: 'fcm', ref: body.token, created_at: input.now }) })) as { id: number }[];
        return json(200, { id: made[0]?.id }, headers);
      } catch {
        // The database refuses a phone until migration 0029 has run.
        return json(503, { error: 'not-ready', message: 'Phone alerts are not switched on on this server yet.' }, headers);
      }
    }
    if (op === 'market-prefs') {
      const p = cleanMarketPrefs(body);
      try {
        await db.call('notify_market_prefs?on_conflict=owner', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ owner, launch_chains: p.launchChains, launch_min_liq: p.launchMinLiqUsd, big_buy_usd: p.bigBuyUsd, liq_drop_pct: p.liqDropPct, updated_at: input.now }) });
      } catch {
        return json(503, { error: 'not-ready', message: 'Market alerts are not switched on on this server yet.' }, headers);
      }
      return json(200, { ok: true, market: p }, headers);
    }
    if (op === 'push-subscribe') {
      if (!vapid) return json(503, { error: 'not-configured', message: 'Browser alerts are not set up on this server yet.' }, headers);
      if (!validPushEndpoint(body.endpoint)) return json(400, { error: 'bad-request' }, headers);
      const existing = await channels();
      const same = existing.find((c) => c.kind === 'webpush' && c.ref === body.endpoint);
      if (same) return json(200, { id: same.id, secret: same.secret }, headers);
      if (existing.length >= MAX_CHANNELS) return json(409, { error: 'limit', message: `You can link up to ${MAX_CHANNELS} places. Remove one first.` }, headers);
      const secret = randomHex(24);
      const made = (await db.call('notify_channels?select=id', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ owner, kind: 'webpush', ref: body.endpoint, secret, created_at: input.now }) })) as { id: number }[];
      return json(200, { id: made[0]?.id, secret }, headers);
    }
    if (op === 'unlink') {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id < 1) return json(400, { error: 'bad-request' }, headers);
      await db.call(`notify_channels?id=eq.${id}&owner=eq.${q}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      return json(200, { ok: true }, headers);
    }
    if (op === 'prefs') {
      const movePct = typeof body.movePct === 'number' && (PCT_CHOICES as readonly number[]).includes(body.movePct) ? body.movePct : 5;
      const enabled = body.enabled !== false;
      const row = { owner, move_pct: movePct, enabled, favourites: body.favourites !== false, bought: body.bought !== false };
      try {
        await db.call('notify_prefs?on_conflict=owner', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row) });
      } catch {
        // Before migration 0029 the table has no favourites/bought columns: the move size and on/off are still saved.
        await db.call('notify_prefs?on_conflict=owner', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ owner, move_pct: movePct, enabled }) });
      }
      return json(200, { ok: true }, headers);
    }
    if (op === 'orders') {
      const given = (Array.isArray(body.orders) ? body.orders.slice(0, MAX_ORDERS) : []).map(cleanOrder).filter((o): o is NonNullable<typeof o> => o !== null);
      const keep = given.map((o) => o.id);
      // What the browser no longer has is dropped; what it has is added if new. An order the server already marked as reached stays that way.
      const have = (await db.call(`user_price_orders?owner=eq.${q}&select=id,hit_at,hit_price`)) as { id: string; hit_at: number | null; hit_price: number | null }[];
      const drop = have.filter((h) => !keep.includes(h.id)).map((h) => h.id);
      if (drop.length > 0) await db.call(`user_price_orders?owner=eq.${q}&id=${encodeURIComponent(inList(drop))}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      if (given.length > 0) await db.call('user_price_orders?on_conflict=owner,id', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(given.map((o) => ({ owner, id: o.id, chain: o.chain, address: o.address, symbol: o.symbol, name: o.name, icon: o.icon, side: o.side, target_usd: o.targetUsd, created_at: o.createdAt }))) });
      return json(200, { saved: given.length, reached: have.filter((h) => h.hit_at !== null && keep.includes(h.id)).map((h) => ({ id: h.id, price: Number(h.hit_price ?? 0) })) }, headers);
    }
    if (op === 'test') {
      if (overBudget(`notify-test:${owner}`, input.now, TESTS_PER_10_MIN, 10 * 60_000)) return json(429, { error: 'rate-limit', message: 'Wait a few minutes before sending another test.' }, { ...headers, 'retry-after': '600' });
      const chs = await channels();
      if (chs.length === 0) return json(409, { error: 'none', message: 'Turn on alerts on this phone or browser first.' }, headers);
      const m: PlannedMessage = { kind: 'move', title: 'Aretia test alert', body: 'If you can read this, alerts reach this device.', url: '/wallet#/favourites' };
      let sent = 0;
      for (const ch of chs) if (await deliver(input.env, input.fetchImpl, db, ch, m, input.now)) sent++;
      return json(200, { sent, of: chs.length }, headers);
    }
    return json(400, { error: 'bad-request' }, headers);
  } catch (e) {
    const detail = e instanceof Error ? /answered (\d{3})/.exec(e.message)?.[1] ?? null : null;
    return json(502, { error: 'database', message: 'Your alert settings could not be reached.', ...(detail ? { status: Number(detail) } : {}) }, headers);
  }
}

/**
 * The tokens to price, round-robin across owners: every owner's first token (their price orders first), then every owner's second,
 * and so on, until `budget` distinct tokens are chosen. The owner the rounds start from moves with `rotate`, so when the budget runs
 * out it is not always the same owners who miss out. A token several owners watch is counted once.
 */
export function fairTokens<T extends { chain: ChainId; address: string }>(owners: readonly string[], watched: (owner: string) => T[], budget: number, rotate = 0): T[] {
  if (owners.length === 0 || budget <= 0) return [];
  const start = ((rotate % owners.length) + owners.length) % owners.length;
  const order = [...owners.slice(start), ...owners.slice(0, start)];
  const lists = order.map((o) => watched(o));
  const out = new Map<string, T>();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let round = 0; round < longest && out.size < budget; round++) {
    for (const list of lists) {
      const t = list[round];
      if (!t) continue;
      const k = watchKey(t.chain, t.address);
      if (!out.has(k)) out.set(k, t);
      if (out.size >= budget) break;
    }
  }
  return [...out.values()];
}

/** The scheduled check: reads what everyone with a linked channel watches, and sends what is owed. */
export async function handleAlertsRun(input: NotifyInput): Promise<TokensOutput> {
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  if (!bearerMatches(input.authorization, input.env.CRON_SECRET?.trim())) return json(401, { error: 'unauthorized' }, headers);
  const base = database(input.env, input.fetchImpl);
  if (!base) return json(503, { error: 'not-configured' }, headers);
  const { db } = base;
  const stats: Record<string, unknown> = { owners: 0, tokens: 0, sent: 0, failed: 0, ordersReached: 0 };
  // Why sends failed, counted by a short code, so a run that delivers nothing says so instead of only "failed: 3".
  const reasons: Record<string, number> = {};
  const why = (reason: string): void => {
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    stats.reasons = reasons;
  };
  // Old link codes, inbox messages, tracked pools and records are removed by the database (migration 0014); best-effort.
  await db.call('rpc/aretia_prune', { method: 'POST', body: JSON.stringify({ now_ms: input.now }) }).catch(() => undefined);
  try {
    // Every channel, in pages ordered by id, so no group of owners can crowd out the rest of a single unordered read.
    const chs: Channel[] = [];
    for (let page = 0, after = 0; page < MAX_CHANNEL_PAGES; page++) {
      const rows = (await db.call(`notify_channels?id=gt.${after}&select=id,owner,kind,ref,secret&order=id.asc&limit=${CHANNEL_PAGE}`)) as Channel[];
      chs.push(...rows);
      if (rows.length < CHANNEL_PAGE) break;
      after = Number(rows[rows.length - 1]!.id);
    }
    const byOwner = new Map<string, Channel[]>();
    for (const c of chs) byOwner.set(c.owner, [...(byOwner.get(c.owner) ?? []), c]);
    const prefs = new Map<string, { movePct: number; enabled: boolean; favourites: boolean; bought: boolean }>();
    const favs = new Map<string, WatchedFavourite[]>();
    const bought = new Map<string, WatchedFavourite[]>();
    const orders = new Map<string, PriceOrder[]>();
    const states = new Map<string, Record<string, number>>();
    const owners = [...byOwner.keys()];
    for (let i = 0; i < owners.length; i += OWNER_BATCH) {
      const list = encodeURIComponent(inList(owners.slice(i, i + OWNER_BATCH)));
      const [p, f, o, s, t] = await Promise.all([
        readPrefs(db, `owner=${list}`),
        db.call(`user_favourites?owner=${list}&select=owner,chain,address,symbol,icon&order=owner.asc,added_at.desc&limit=5000`) as Promise<{ owner: string; chain: ChainId; address: string; symbol: string; icon: string | null }[]>,
        db.call(`user_price_orders?owner=${list}&hit_at=is.null&select=owner,id,chain,address,symbol,name,icon,side,target_usd,created_at&limit=2000`) as Promise<{ owner: string; id: string; chain: ChainId; address: string; symbol: string; name: string; icon: string | null; side: 'buy' | 'sell'; target_usd: number; created_at: number }[]>,
        db.call(`notify_state?owner=${list}&select=owner,token_key,baseline&limit=20000`) as Promise<{ owner: string; token_key: string; baseline: number }[]>,
        // The wallet's saved swaps (only those it chose to save), newest first: the tokens it bought.
        (db.call(`user_trades?owner=${list}&select=owner,data&order=owner.asc,at.desc&limit=3000`) as Promise<{ owner: string; data: unknown }[]>).catch(() => [] as { owner: string; data: unknown }[]),
      ]);
      for (const r of p) prefs.set(r.owner!, { movePct: r.move_pct, enabled: r.enabled, favourites: r.favourites ?? true, bought: r.bought ?? true });
      const tradesBy = new Map<string, { data: unknown }[]>();
      for (const r of t) tradesBy.set(r.owner, [...(tradesBy.get(r.owner) ?? []), r]);
      for (const [o, rows] of tradesBy) bought.set(o, boughtTokens(rows));
      for (const r of f) {
        const list = favs.get(r.owner) ?? [];
        if (list.length < MAX_WATCHED_PER_OWNER) list.push({ chain: r.chain, address: r.address, symbol: r.symbol, icon: r.icon });
        favs.set(r.owner, list);
      }
      for (const r of o) orders.set(r.owner, [...(orders.get(r.owner) ?? []), { id: r.id, chain: r.chain, address: r.address, symbol: r.symbol, name: r.name, icon: r.icon, side: r.side, targetUsd: Number(r.target_usd), createdAt: Number(r.created_at), hitAt: null, hitPrice: null }]);
      for (const r of s) states.set(r.owner, { ...(states.get(r.owner) ?? {}), [r.token_key]: Number(r.baseline) });
    }
    stats.owners = owners.length;
    // What each owner's price alerts watch: their favourites and the tokens they bought, each as they chose (both on unless switched off).
    const watchedOf = (o: string): WatchedFavourite[] => {
      const pref = prefs.get(o) ?? { movePct: 5, enabled: true, favourites: true, bought: true };
      const f = pref.favourites ? favs.get(o) ?? [] : [];
      const have = new Set(f.map((x) => watchKey(x.chain, x.address)));
      const b = pref.bought ? (bought.get(o) ?? []).filter((x) => !have.has(watchKey(x.chain, x.address))) : [];
      const coins = isDeviceOwner(o) ? DEVICE_COINS.filter((x) => !have.has(watchKey(x.chain, x.address))) : [];
      return [...f, ...b, ...coins];
    };

    // Liquidation warnings go first: they cannot wait for the rest. A failure here leaves the other alerts as they were.
    try {
      Object.assign(stats, await runLiqAlerts({
        db,
        fetchImpl: input.fetchImpl,
        now: input.now,
        owners: owners.filter((o) => (prefs.get(o) ?? { enabled: true }).enabled),
        state: (o) => states.get(o) ?? {},
        send: async (o, m) => {
          let any = false;
          for (const ch of byOwner.get(o) ?? []) if (await deliver(input.env, input.fetchImpl, db, ch, m, input.now, why)) any = true;
          return any;
        },
      }));
    } catch (e) {
      stats.liquidation = e instanceof Error ? e.message.slice(0, 120) : 'failed';
    }

    // One price lookup for every token anyone watches, however many people watch it, within a budget shared fairly.
    const tokens = fairTokens(owners, (o) => [
      ...(orders.get(o) ?? []).map((x) => ({ chain: x.chain, address: x.address, symbol: x.symbol, name: x.name, icon: x.icon, addedAt: input.now })),
      ...watchedOf(o).map((f) => ({ chain: f.chain, address: f.address, symbol: f.symbol, name: '', icon: f.icon, addedAt: input.now })),
    ], PRICE_BUDGET, Math.floor(input.now / 60_000));
    stats.tokens = tokens.length;
    const prices: Record<string, number | null> = {};
    if (tokens.length > 0) for (const r of await rowsFromFavourites(tokens, input.fetchImpl, () => input.now)) prices[watchKey(r.chain, r.address)] = r.priceUsd;

    for (const owner of owners) {
      const pref = prefs.get(owner) ?? { movePct: 5, enabled: true, favourites: true, bought: true };
      if (!pref.enabled) continue;
      const plan = planForOwner({ movePct: pref.movePct, favourites: watchedOf(owner), orders: orders.get(owner) ?? [], baselines: states.get(owner) ?? {} }, prices, input.now);
      let delivered = plan.messages.length === 0;
      for (const m of plan.messages) {
        let any = false;
        for (const ch of byOwner.get(owner) ?? []) if (await deliver(input.env, input.fetchImpl, db, ch, m, input.now, why)) any = true;
        if (any) {
          stats.sent = Number(stats.sent) + 1;
          delivered = true;
        } else stats.failed = Number(stats.failed) + 1;
      }
      // What was reported is remembered only if it reached somewhere, so a failed send is tried again on the next run.
      if (!delivered) continue;
      const q = encodeURIComponent(owner);
      const rows = Object.entries(plan.baselines).map(([token_key, baseline]) => ({ owner, token_key, baseline, updated_at: input.now }));
      if (rows.length > 0) await db.call('notify_state?on_conflict=owner,token_key', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
      const old = Object.keys(states.get(owner) ?? {}).filter((k) => !(k in plan.baselines) && !isPerpKey(k));
      if (old.length > 0) await db.call(`notify_state?owner=eq.${q}&token_key=${encodeURIComponent(inList(old))}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
      for (const h of plan.hitOrders) {
        await db.call(`user_price_orders?owner=eq.${q}&id=eq.${encodeURIComponent(h.id)}`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ hit_at: input.now, hit_price: h.price }) });
        stats.ordersReached = Number(stats.ordersReached) + 1;
      }
    }

    // Market alerts (launches, large buys, liquidity drops). A failure here, such as the index being slow or migration 0026 not
    // yet run, is noted in the answer and leaves the price alerts above as they were.
    try {
      const enabledOwners = owners.filter((o) => (prefs.get(o) ?? { enabled: true }).enabled);
      Object.assign(stats, await runMarketAlerts({
        env: input.env,
        fetchImpl: input.fetchImpl,
        db,
        now: input.now,
        owners: enabledOwners,
        favourites: (o) => favs.get(o) ?? [],
        send: async (o, m) => {
          let any = false;
          for (const ch of byOwner.get(o) ?? []) if (await deliver(input.env, input.fetchImpl, db, ch, m, input.now, why)) any = true;
          return any;
        },
      }));
    } catch (e) {
      stats.market = e instanceof Error ? e.message.slice(0, 120) : 'failed';
    }
    return json(200, stats, headers);
  } catch (e) {
    const detail = e instanceof Error ? e.message.slice(0, 120) : 'failed';
    return json(502, { error: 'run', detail, ...stats }, headers);
  }
}

