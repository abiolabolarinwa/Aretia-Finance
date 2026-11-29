import { describe, expect, it } from 'vitest';
import { forgetSavedChartLook, themedFallback } from './walletTvChart';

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

describe('the chart library own saved look', () => {
  it('is cleared, so a light theme saved earlier cannot win over dark mode', () => {
    const m = new Map<string, string>([['tradingview.current_theme.name', 'light'], ['tradingview.chartproperties', '{}'], ['tradingview.chart.lastUsedTimeBasedResolution', '15']]);
    forgetSavedChartLook({ removeItem: (k: string) => void m.delete(k) });
    expect(m.has('tradingview.current_theme.name')).toBe(false);
    expect(m.has('tradingview.chartproperties')).toBe(false);
    expect(m.get('tradingview.chart.lastUsedTimeBasedResolution')).toBe('15');
  });
  it('does not fail without storage', () => {
    expect(() => forgetSavedChartLook(null)).not.toThrow();
  });
});
