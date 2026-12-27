import { resolveEndpoint } from '../../api/_cfLocal';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { clearTokenOrigin, onLaunchedToken, openTokenFrom, tokenOrigin } from './walletRoute';
import { ago, launchStats, tokenHref } from './walletLaunchBox';
import { keptLaunch, readLaunches } from './launchRows';
import { verifiedChecker } from './launchBoxVerified';

describe('Launch Box page', () => {
  it('links each row to the token page Discover opens, never to the retired /token page', () => {
    expect(tokenHref({ chain: 'bnb', address: '0xABCDEF0000000000000000000000000000000001' })).toBe('#/swings/bnb/0xabcdef0000000000000000000000000000000001');
    expect(tokenHref({ chain: 'solana', address: 'AbCd1234' })).toBe('#/swings/solana/AbCd1234');
  });

  it('says how old data is in plain words', () => {
    const now = 10_000_000_000;
    expect(ago(null, now)).toBe('never');
    expect(ago(now - 30_000, now)).toBe('just now');
    expect(ago(now - 10 * 60_000, now)).toBe('10 min ago');
    expect(ago(now - 5 * 3_600_000, now)).toBe('5 h ago');
    expect(ago(now - 3 * 86_400_000, now)).toBe('3 d ago');
  });

  it('shows the Verified badge from the site\'s verified list, by its rules (audit I-26)', () => {
    const now = () => Date.parse('2026-11-10T00:00:00Z');
    const entry = { token: '0xABCDEF0000000000000000000000000000000001', chain: 'bnb' as const, date: '2026-11-02', checked: ['supply-fixed', 'powers-given-up', 'identity-matches', 'pool-locked'] as const, evidence: 'https://aretiafinance.org/docs/verified/x.txt' };
    const check = verifiedChecker([entry], now);
    expect(check('bnb', '0xabcdef0000000000000000000000000000000001')).toBe(true);
    expect(check('bnb', '0xabcdef0000000000000000000000000000000002')).toBe(false);
    expect(check('ethereum', '0xabcdef0000000000000000000000000000000001')).toBe(false);
    // An entry that does not record all four checks never shows a badge.
    expect(verifiedChecker([{ ...entry, checked: ['supply-fixed'] }], now)('bnb', entry.token)).toBe(false);
    // The site's own list is used by default (empty until a token is verified).
    expect(verifiedChecker()('bnb', entry.token)).toBe(false);
  });
});

describe('the wallet page has Launch Box', () => {
  const page = readFileSync(new URL('../pages/wallet/index.astro', import.meta.url), 'utf8');
  const sidebar = page.slice(page.indexOf('<nav class="wapp__nav"'), page.indexOf('</nav>', page.indexOf('<nav class="wapp__nav"')));
  it('has a sidebar entry called Launch Box and a pane for it', () => {
    expect(sidebar).toContain('data-nav="launchbox"');
    expect(sidebar).toContain('Launch Box');
    expect(page).toContain('data-pane="launchbox"');
    expect(page).toContain('data-lb-root');
  });
  it('has no second title above the list: the page heading is hidden for Launch Box', () => {
    expect(page).toContain("[data-view='launchbox']) .wapp__top h1 { display: none; }");
  });
  it('does not ask for a wallet to look at it', () => {
    expect(page).toMatch(/\[data-connected='false'\]\[data-view='launchbox'\] \.wapp__gate \{ display: none; \}/);
  });
});

describe('the server wiring', () => {
  it('reaches the two Launch Box paths through the shared handler', () => {
    expect(resolveEndpoint('/api/launchbox')).toEqual({ name: 'swings-data', query: { route: 'launchbox' } });
    expect(resolveEndpoint('/api/launchbox-run')).toEqual({ name: 'swings-data', query: { route: 'launchbox-run' } });
  });
});

describe('the headline numbers', () => {
  it('adds up what is known and shows a dash for what is not', () => {
    expect(launchStats([{ volume24hUsd: 100, liquidityUsd: 40 }, { volume24hUsd: null, liquidityUsd: 10 }, { volume24hUsd: 50, liquidityUsd: null }])).toEqual({ tokens: 3, volumeUsd: 150, liquidityUsd: 50 });
    expect(launchStats([{ volume24hUsd: null, liquidityUsd: null }])).toEqual({ tokens: 1, volumeUsd: null, liquidityUsd: null });
    expect(launchStats([])).toEqual({ tokens: 0, volumeUsd: null, liquidityUsd: null });
  });
  it('ignores a figure that is not a usable number', () => {
    expect(launchStats([{ volume24hUsd: Number.NaN, liquidityUsd: -5 }, { volume24hUsd: 7, liquidityUsd: 3 }])).toEqual({ tokens: 2, volumeUsd: 7, liquidityUsd: 3 });
  });
});

describe('the list on its own', () => {
  it('draws no chart of its own: a token opens on its page', () => {
    const src = readFileSync(new URL('./walletLaunchBox.ts', import.meta.url), 'utf8');
    expect(src).not.toContain('mountTvChart');
    expect(src).not.toContain('wapp-lb__chart');
  });
});

describe('the token page list for someone from Launch Box', () => {
  const launch = { chain: 'bnb' as const, address: '0xAb', symbol: 'AAA', name: 'A', decimals: 18, createdAt: 1_000, priceUsd: null, change24h: null, volume24hUsd: null, liquidityUsd: null, capUsd: null, capKind: null, pool: null };
  it('is the tokens created on Aretia, and keeps the last list when a read fails', async () => {
    const good = (async () => new Response(JSON.stringify({ launches: [launch] }))) as unknown as typeof fetch;
    expect((await readLaunches(good)).map((r) => r.symbol)).toEqual(['AAA']);
    expect(keptLaunch('bnb', '0xAB')?.decimals).toBe(18);
    expect(keptLaunch('ethereum', '0xAB')).toBeUndefined();
    const bad = (async () => new Response('', { status: 502 })) as unknown as typeof fetch;
    expect(await readLaunches(bad)).toHaveLength(1);
  });
});

describe('the token page arrow', () => {
  it('returns to where the token was opened from, and to Discover for any other token', () => {
    vi.stubGlobal('location', { hash: '', pathname: '/launchbox', search: '' });
    vi.stubGlobal('document', { documentElement: { classList: { add: () => undefined, remove: () => undefined } } });
    openTokenFrom('bnb', '0xABCDEF0000000000000000000000000000000001', '#/launchbox');
    expect(location.hash).toBe('#/swings/bnb/0xabcdef0000000000000000000000000000000001');
    expect(tokenOrigin('bnb', '0xabcdef0000000000000000000000000000000001')).toBe('#/launchbox');
    expect(tokenOrigin('bnb', '0xabcdef0000000000000000000000000000000002')).toBeNull();
    expect(onLaunchedToken()).toBe(true);
    clearTokenOrigin();
    expect(onLaunchedToken()).toBe(false);
    vi.unstubAllGlobals();
  });
});
