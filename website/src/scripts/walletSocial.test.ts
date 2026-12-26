import { describe, expect, it } from 'vitest';
import { cleanTrending, traderName } from './walletSocial';

const t = (symbol: string, address: string, h24: number | null, vol: number, trades: number) => ({
  chain: 'bnb' as never,
  base: { address, symbol, name: symbol, logo: null },
  price: { usd: 1 },
  changePct: { h24 },
  volume: { usd: { h24: vol } },
  txns: { buys: { h24: trades / 2 }, sells: { h24: trades / 2 } },
});

describe('trending on Social', () => {
  it('drops flat, thin and wash-traded markets and keeps one token per ticker', () => {
    const out = cleanTrending([
      t('REAL', '0x1', 12, 5_000_000, 4000),
      t('CASHCAT', '0x2', 0, 55_000_000, 40),
      t('FLAT', '0x3', 0.05, 1_000_000, 500),
      t('THIN', '0x4', 30, 100_000, 10),
      t('WASH', '0x5', 5, 60_000_000, 100),
      t('DUP', '0x6', 4, 2_000_000, 300),
      t('dup', '0x7', 9, 900_000, 300),
      t('RUG', '0x8', -100, 9_000_000, 900),
    ]);
    expect(out.map((p) => p.base.address)).toEqual(['0x1', '0x6']);
  });
});

describe('traderName', () => {
  it('gives each wallet the same friendly name every time, whatever the letter case, and different wallets different names', () => {
    const a = '0x88aA000000000000000000000000000000000904';
    expect(traderName(a)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{1,2}$/);
    expect(traderName(a.toLowerCase())).toBe(traderName(a));
    expect(traderName('0x76000000000000000000000000000000000006b6a')).not.toBe(traderName(a));
  });
});
