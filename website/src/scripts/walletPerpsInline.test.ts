// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HlClient, HlStream, PerpMarket } from '../swings/perps/hyperliquid';
import { filterPerps, perpsBoard, perpSubLine, resetPerpsBoard } from './walletPerpsInline';

const mk = (coin: string, o: Partial<PerpMarket>): PerpMarket => ({
  coin, asset: 0, szDecimals: 2, maxLeverage: 20, onlyIsolated: false, markPx: 10, midPx: null, oraclePx: null, prevDayPx: null,
  change24h: null, fundingHourly: null, openInterestUsd: null, volume24hUsd: null, ...o,
});
const rows = [
  mk('BTC', { change24h: 2, fundingHourly: 0.0001, openInterestUsd: 9e9, volume24hUsd: 5e9 }),
  mk('ETH', { change24h: -3, fundingHourly: -0.0002, openInterestUsd: 4e9, volume24hUsd: 8e9 }),
  mk('SOL', { change24h: 6, fundingHourly: 0.0005, openInterestUsd: 1e9, volume24hUsd: 2e9 }),
  mk('DOGE', { change24h: -1 }),
];
const quiet = { onMids: () => () => undefined, onPrice: () => () => undefined } as unknown as HlStream;
const coins = (l: PerpMarket[]): string[] => l.map((m) => m.coin);

describe('perps on Markets', () => {
  beforeEach(() => resetPerpsBoard());

  it('orders by volume and open interest, missing numbers last', () => {
    expect(coins(filterPerps(rows, 'volume'))).toEqual(['ETH', 'BTC', 'SOL', 'DOGE']);
    expect(coins(filterPerps(rows, 'oi'))).toEqual(['BTC', 'ETH', 'SOL', 'DOGE']);
  });

  it('keeps only risers in Gainers and only fallers in Losers', () => {
    expect(coins(filterPerps(rows, 'gainers'))).toEqual(['SOL', 'BTC']);
    expect(coins(filterPerps(rows, 'losers'))).toEqual(['ETH', 'DOGE']);
  });

  it('orders funding high and low', () => {
    expect(coins(filterPerps(rows, 'fundingHigh'))).toEqual(['SOL', 'BTC', 'ETH', 'DOGE']);
    expect(coins(filterPerps(rows, 'fundingLow'))).toEqual(['ETH', 'BTC', 'SOL', 'DOGE']);
    expect(perpSubLine(rows[0]!, 'fundingHigh')).toMatch(/^Fund \+0\.0100%/);
  });

  it('draws cards under the switch and changes filter in place; a card opens its market', async () => {
    const client = { markets: async () => rows } as unknown as HlClient;
    const opened: string[] = [];
    const sw = document.createElement('div');
    sw.className = 'wapp-asset';
    const box = perpsBoard({ assets: sw, client, open: (c) => opened.push(c), stream: quiet });
    document.body.append(box);
    await vi.waitFor(() => expect(box.querySelector('[data-perp-px="BTC"]')).not.toBeNull());
    expect(box.querySelector('.wapp-asset')).toBe(sw);
    const syms = (): string[] => [...box.querySelectorAll('.wapp-bd__sym')].map((e) => e.textContent ?? '');
    expect(syms()).toEqual(['ETH', 'BTC', 'SOL', 'DOGE']);
    box.querySelector<HTMLButtonElement>('[data-perp="losers"]')!.click();
    expect(syms()).toEqual(['ETH', 'DOGE']);
    box.querySelector<HTMLElement>('.wapp-bd__card')!.click();
    expect(opened).toEqual(['ETH']);
    box.remove();
  });
});

describe('top movers', () => {
  it('takes the biggest moves either way among markets with real volume', async () => {
    const { topMovers } = await import('./walletPerpsInline');
    const ms = [
      mk('A', { change24h: 3, volume24hUsd: 5e6 }),
      mk('B', { change24h: -9, volume24hUsd: 5e6 }),
      mk('C', { change24h: 20, volume24hUsd: 1e5 }),
      mk('D', { change24h: null, volume24hUsd: 5e6 }),
    ];
    expect(topMovers(ms).map((m) => m.coin)).toEqual(['B', 'A']);
  });

  it('moves the prices on the cards as the live feed sends them', async () => {
    resetPerpsBoard();
    let push: ((m: Record<string, number>) => void) | null = null;
    let stopped = false;
    const stream = { onMids: (fn: (m: Record<string, number>) => void) => ((push = fn), () => (stopped = true)), onPrice: () => () => undefined } as unknown as HlStream;
    const client = { markets: async () => rows } as unknown as HlClient;
    const box = perpsBoard({ assets: document.createElement('div'), client, stream });
    document.body.append(box);
    await vi.waitFor(() => expect(box.querySelector('[data-perp-px="BTC"]')).not.toBeNull());
    const btc = (): string => box.querySelector<HTMLElement>('[data-perp-px="BTC"]')!.textContent ?? '';
    const before = btc();
    push!({ BTC: 98765.4 });
    await vi.waitFor(() => expect(btc()).not.toBe(before));
    expect(btc()).toContain('98');
    box.remove();
    push!({ BTC: 1 });
    await Promise.resolve();
    expect(stopped).toBe(true);
  });
});
