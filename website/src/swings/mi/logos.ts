/**
 * Token logo refresher: finds a picture for the tokens the index knows and stores it with the token, so lists carry the logo themselves and a
 * visitor's browser asks no outside service for it (owner 2026-12-12).
 *
 * Solana: the token's own metadata on the chain. The Metaplex metadata account (or, for Token-2022, the mint's metadata extension) names a
 * JSON file whose "image" is the picture; a URI that is itself a picture is used as it is. EVM chains keep no picture on the chain, so the
 * open Trust Wallet collection is used: its token list first, then its per-token picture when that file exists.
 *
 * Each pass takes the tokens of listed pools first, never-tried first, then the ones tried longest ago (a day for a token with no picture,
 * a month for one with a picture). A token with no picture is recorded as tried, so it is not asked about on every pass.
 */
import type { MiChain, MiChainConfig } from './chains.js';
import type { Read } from './rpc.js';
import type { MiStore } from './store.js';
import { metadataAddress, parseMetadata, parseToken2022Metadata } from './solana/accounts.js';
import { accounts } from './solana/engine.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

export interface LogoReport {
  chain: string;
  ok: boolean;
  considered: number;
  found: number;
  none: number;
  error: string | null;
  durationMs: number;
}

/** Tokens considered per pass; a pass that fills it means there is more, so the task runs again soon. */
export const LOGO_LIMIT = 600;

export interface LogoDeps {
  chain: MiChainConfig;
  /** The chain's node (Solana only). */
  read?: Read;
  store: MiStore;
  now: () => number;
  budgetMs: number;
  fetchImpl?: typeof fetch;
  limit?: number;
}

/** Trust Wallet's folder name for each chain. */
export const TRUST_NET: Partial<Record<MiChain, string>> = {
  solana: 'solana',
  ethereum: 'ethereum',
  base: 'base',
  bnb: 'smartchain',
  polygon: 'polygon',
};
const TRUST = 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains';

/** A picture address that may be stored: https (IPFS and Arweave links turned into their public gateways), short, no spaces. Pure. */
export function cleanImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let u = raw.trim();
  if (u.startsWith('ipfs://')) u = `https://ipfs.io/ipfs/${u.slice(7).replace(/^ipfs\//, '')}`;
  else if (u.startsWith('ar://')) u = `https://arweave.net/${u.slice(5)}`;
  if (!/^https:\/\/[^\s"'<>]+$/.test(u) || u.length > 500) return null;
  return u;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i;

/**
 * A fetch with a time limit that follows redirects itself: Arweave answers with a redirect to "//<id>.arweave.net/...", which Node's fetch
 * does not follow (it hands back the 302), so every Arweave-hosted Solana logo came out empty. Up to four hops, https only.
 */
async function fetchWithin(fetchImpl: typeof fetch, url: string, init: RequestInit, ms: number): Promise<Response | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    let at = url;
    for (let hop = 0; hop < 5; hop++) {
      const res = await fetchImpl(at, { ...init, signal: ctl.signal, redirect: 'manual' });
      if (res.status < 300 || res.status >= 400) return res;
      // Arweave, asked for JSON, sends the redirect's address in the body ({"location": "//..."}) and not in the Location header.
      let loc = res.headers.get('location');
      if (!loc) {
        const body = await res.text().catch(() => '');
        try {
          const j = JSON.parse(body) as { location?: unknown };
          if (typeof j.location === 'string') loc = j.location;
        } catch {
          // not JSON
        }
      }
      if (!loc) return null;
      const next = new URL(loc, at);
      if (next.protocol !== 'https:') return null;
      at = next.toString();
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** The picture named by a Solana token's metadata URI: the JSON's "image", or the URI itself when it is a picture. */
export async function imageFromUri(uri: string, fetchImpl: typeof fetch): Promise<string | null> {
  const url = cleanImageUrl(uri);
  if (!url) return null;
  if (IMAGE_EXT.test(url)) return url;
  const res = await fetchWithin(fetchImpl, url, { headers: { accept: 'application/json, image/*' } }, 20_000);
  if (!res || !res.ok) return null;
  const type = res.headers.get('content-type') ?? '';
  if (type.startsWith('image/')) return url;
  const text = await res.text().catch(() => '');
  if (text.length > 200_000) return null;
  try {
    const j = JSON.parse(text) as { image?: unknown; properties?: { files?: { uri?: unknown; type?: unknown }[] } };
    return cleanImageUrl(j.image) ?? cleanImageUrl(j.properties?.files?.find((f) => typeof f?.type === 'string' && f.type.startsWith('image/'))?.uri);
  } catch {
    return null;
  }
}

/** Trust Wallet's token list for one chain, lower-case address -> picture; kept for 12 hours. */
const listCache = new Map<string, { at: number; map: Map<string, string> }>();
async function trustList(net: string, fetchImpl: typeof fetch, now: number): Promise<Map<string, string>> {
  const hit = listCache.get(net);
  if (hit && now - hit.at < 12 * 3_600_000) return hit.map;
  const map = new Map<string, string>();
  const res = await fetchWithin(fetchImpl, `${TRUST}/${net}/tokenlist.json`, { headers: { accept: 'application/json' } }, 10_000);
  if (res?.ok) {
    try {
      const j = (await res.json()) as { tokens?: { address?: unknown; logoURI?: unknown }[] };
      for (const t of j.tokens ?? []) {
        const logo = cleanImageUrl(t.logoURI);
        if (typeof t.address === 'string' && logo) map.set(t.address.toLowerCase(), logo);
      }
    } catch {
      // an unreadable list: the per-token pictures are still tried
    }
  }
  listCache.set(net, { at: now, map });
  return map;
}

/** Trust Wallet's per-token picture, when the file exists. */
async function trustPicture(net: string, address: string, solana: boolean, fetchImpl: typeof fetch): Promise<string | null> {
  let a = address;
  if (!solana) {
    const c = checksumAddress(address);
    if (!c) return null;
    a = c;
  }
  const url = `${TRUST}/${net}/assets/${a}/logo.png`;
  const res = await fetchWithin(fetchImpl, url, { method: 'HEAD' }, 5_000);
  return res?.ok ? url : null;
}

/** DexScreener's name for each chain. */
export const DEX_NET: Partial<Record<MiChain, string>> = {
  solana: 'solana',
  ethereum: 'ethereum',
  base: 'base',
  bnb: 'bsc',
  polygon: 'polygon',
};

/** Pictures DexScreener holds for up to 30 tokens, by address (lower case on EVM chains). Pure apart from the one request. */
export async function dexPictures(net: string, addresses: readonly string[], fetchImpl: typeof fetch): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!addresses.length) return out;
  const res = await fetchWithin(fetchImpl, `https://api.dexscreener.com/tokens/v1/${net}/${addresses.join(',')}`, {}, 8_000);
  if (!res?.ok) return out;
  const body = (await res.json().catch(() => null)) as unknown;
  if (!Array.isArray(body)) return out;
  for (const pair of body as { baseToken?: { address?: unknown }; info?: { imageUrl?: unknown } }[]) {
    const a = pair?.baseToken?.address;
    const img = cleanImageUrl(pair?.info?.imageUrl);
    if (typeof a !== 'string' || !img) continue;
    const k = net === 'solana' ? a : a.toLowerCase();
    if (!out.has(k)) out.set(k, img);
  }
  return out;
}

/** Runs `f` over `items`, `n` at a time. */
async function inParallel<T>(items: readonly T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await f(items[i++]!);
  }));
}

export async function refreshLogos(d: LogoDeps): Promise<LogoReport> {
  const t0 = d.now();
  const fetchImpl = d.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const solana = d.chain.kind === 'solana';
  const net = TRUST_NET[d.chain.id];
  const r: LogoReport = { chain: d.chain.id, ok: true, considered: 0, found: 0, none: 0, error: null, durationMs: 0 };
  try {
    const tokens = await d.store.tokensNeedingLogo(d.chain.id, t0, d.limit ?? LOGO_LIMIT);
    r.considered = tokens.length;
    const deadline = t0 + d.budgetMs;
    const list = !solana && net ? await trustList(net, fetchImpl, t0) : new Map<string, string>();
    for (let i = 0; i < tokens.length && d.now() < deadline; i += 100) {
      const group = tokens.slice(i, i + 100);
      const uris = new Map<string, string>();
      if (solana && d.read) {
        // The metadata accounts and the mints together, in one node request each hundred.
        const mdOf = new Map<string, string>();
        for (const t of group) {
          const md = metadataAddress(t.address);
          if (md) mdOf.set(t.address, md);
        }
        const got = await accounts(d.read, [...mdOf.values(), ...group.map((t) => t.address)]);
        for (const t of group) {
          const md = mdOf.get(t.address);
          const mdBytes = md ? got.get(md) : undefined;
          const mintBytes = got.get(t.address);
          const parsed = (mdBytes ? parseMetadata(mdBytes) : null) ?? (mintBytes ? parseToken2022Metadata(mintBytes) : null);
          if (parsed?.uri) uris.set(t.address, parsed.uri);
        }
      }
      const at = d.now();
      const logos = new Map<string, string | null>();
      await inParallel(group, 8, async (t) => {
        let logo: string | null = null;
        if (solana) {
          const uri = uris.get(t.address);
          if (uri) logo = await imageFromUri(uri, fetchImpl);
        } else logo = list.get(t.address.toLowerCase()) ?? null;
        if (!logo && net) logo = await trustPicture(net, t.address, solana, fetchImpl);
        logos.set(t.key, logo);
      });
      // Most new tokens are in neither place; DexScreener holds the picture their makers gave it, 30 tokens a request.
      const dex = DEX_NET[d.chain.id];
      const left = group.filter((t) => !logos.get(t.key));
      for (let j = 0; dex && j < left.length && d.now() < deadline; j += 30) {
        const part = left.slice(j, j + 30);
        const got = await dexPictures(dex, part.map((t) => t.address), fetchImpl);
        for (const t of part) {
          const logo = got.get(solana ? t.address : t.address.toLowerCase());
          if (logo) logos.set(t.key, logo);
        }
      }
      for (const t of group) {
        const logo = logos.get(t.key) ?? null;
        await d.store.setTokenLogo(t.key, logo, at);
        if (logo) r.found++;
        else r.none++;
      }
    }
  } catch (e) {
    r.ok = false;
    r.error = (e instanceof Error ? e.message : 'the logo refresh failed').slice(0, 300);
  }
  r.durationMs = d.now() - t0;
  return r;
}

/** An EVM address in its checksummed (mixed-case) form, as Trust Wallet names its folders; null when it is not an address. Pure. */
export function checksumAddress(address: string): string | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
  const lower = address.slice(2).toLowerCase();
  const hash = keccak_256(new TextEncoder().encode(lower));
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    const nibble = (hash[i >> 1]! >> (i % 2 === 0 ? 4 : 0)) & 0xf;
    out += nibble >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  }
  return out;
}
