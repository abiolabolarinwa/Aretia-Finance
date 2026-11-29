import { describe, expect, it } from 'vitest';
import { themedFallback } from './walletTvChart';

describe('the backup chart in light and dark mode', () => {
  const url = 'https://www.geckoterminal.com/solana/pools/abc?embed=1&info=0&swaps=1&grayscale=0&light_chart=1&chart_type=price&resolution=15m';
  it('asks GeckoTerminal for a dark chart in dark mode and a light one in light mode', () => {
    expect(new URL(themedFallback(url, 'dark')).searchParams.get('light_chart')).toBe('0');
    expect(new URL(themedFallback(url, 'light')).searchParams.get('light_chart')).toBe('1');
    expect(new URL(themedFallback(url, 'dark')).searchParams.get('resolution')).toBe('15m');
  });
  it('leaves an address it cannot read as it is', () => {
    expect(themedFallback('not a url', 'dark')).toBe('not a url');
  });
});
