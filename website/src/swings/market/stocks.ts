/**
 * Markets > Stocks: tokenised shares and funds, a fixed list Aretia checked by hand (2026-12-01), not a ranking from an outside service.
 * Each token was checked on its own chain against its issuer before it went in:
 * - xStocks (Backed) on Solana: every mint here is a Token-2022 mint with the same mint authority (7pt9tkct…) and metadata update authority
 *   (5aMNNLQJ…), and every address starts with "Xs".
 * - Ondo Global Markets on Ethereum and BNB Chain: every token here is a beacon proxy pointing at the same beacon on its chain (…47ed1598 on
 *   Ethereum, …dda73315 on BNB Chain). A look-alike "AMZNon" on Ethereum without that beacon was left out.
 * Prices and pools come from DexScreener, as Favourites read theirs (registryRows.ts). A stock token is not the share: it follows the share's
 * price and trades around the clock, also while the stock market is closed.
 */
import type { ChainId } from '../core/types.js';
import type { MarketRow } from './types.js';
import { rowsFromFavourites } from './registryRows.js';

export interface StockToken {
  chain: ChainId;
  address: string;
  symbol: string;
  name: string;
  issuer: 'xStocks' | 'Ondo';
}

const X = (address: string, symbol: string, name: string): StockToken => ({ chain: 'solana', address, symbol, name, issuer: 'xStocks' });
const ETH = (address: string, symbol: string, name: string): StockToken => ({ chain: 'ethereum', address, symbol, name, issuer: 'Ondo' });
const BNB = (address: string, symbol: string, name: string): StockToken => ({ chain: 'bnb', address, symbol, name, issuer: 'Ondo' });

export const STOCKS: readonly StockToken[] = [
  X('XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', 'TSLAx', 'Tesla xStock'),
  X('Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', 'NVDAx', 'NVIDIA xStock'),
  X('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', 'AAPLx', 'Apple xStock'),
  X('XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', 'MSFTx', 'Microsoft xStock'),
  X('XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', 'GOOGLx', 'Alphabet xStock'),
  X('Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg', 'AMZNx', 'Amazon.com xStock'),
  X('Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu', 'METAx', 'Meta xStock'),
  X('XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1', 'CRCLx', 'Circle xStock'),
  X('Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu', 'COINx', 'Coinbase xStock'),
  X('XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg', 'HOODx', 'Robinhood xStock'),
  X('XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', 'MSTRx', 'MicroStrategy xStock'),
  X('XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4', 'PLTRx', 'Palantir xStock'),
  X('XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo', 'AVGOx', 'Broadcom xStock'),
  X('XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM', 'INTCx', 'Intel xStock'),
  X('Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8', 'SPCXx', 'SpaceX xStock'),
  X('Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc', 'GMEx', 'GameStop xStock'),
  X('XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2', 'MCDx', "McDonald's xStock"),
  X('XsaBXg8dU5cPM6ehmVctMkVqoiRG2ZjMo1cyBJ3AykQ', 'KOx', 'Coca-Cola xStock'),
  X('Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x', 'BRK.Bx', 'Berkshire Hathaway xStock'),
  X('XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', 'SPYx', 'S&P 500 xStock'),
  X('Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ', 'QQQx', 'Nasdaq 100 xStock'),
  X('XsjQP3iMAaQ3kQScQKthQpx9ALRbjKAjQtHg6TFomoc', 'TQQQx', 'TQQQ xStock'),
  X('Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re', 'GLDx', 'Gold xStock'),
  X('XsxAd6okt8y1RRK6gNg7iJaqiWNiq5Md5EDf3ZrF2dm', 'SLVx', 'iShares Silver Trust xStock'),
  ETH('0xf6b1117ec07684D3958caD8BEb1b302bfD21103f', 'TSLAon', 'Tesla (Ondo)'),
  ETH('0x2D1F7226Bd1F780AF6B9A49DCC0aE00E8Df4bDEE', 'NVDAon', 'NVIDIA (Ondo)'),
  ETH('0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c', 'AAPLon', 'Apple (Ondo)'),
  ETH('0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc', 'GOOGLon', 'Alphabet (Ondo)'),
  ETH('0x59644165402b611b350645555B50Afb581C71EB2', 'METAon', 'Meta Platforms (Ondo)'),
  ETH('0x050362Ab1072Cb2Ce74d74770E22A3203Ad04ee5', 'MUon', 'Micron Technology (Ondo)'),
  ETH('0x0c666485b02F7A87d21AdD7AEb9F5e64975AA490', 'PLTRon', 'Palantir (Ondo)'),
  ETH('0x3632DEa96A953C11dac2f00b4A05a32CD1063fAE', 'CRCLon', 'Circle (Ondo)'),
  ETH('0xc9eef266834730340A55B6CC24621B31BAF55581', 'SPCXon', 'SpaceX (Ondo)'),
  ETH('0xFdA09936DbD717368De0835bA441d9E62069d36f', 'INTCon', 'Intel (Ondo)'),
  ETH('0x3Cafdbfe682aec17d5acE2f97A2f3ab3dCf6a4A9', 'TSMon', 'TSMC (Ondo)'),
  ETH('0xFeDC5f4a6c38211c1338aa411018DFAf26612c08', 'SPYon', 'SPDR S&P 500 ETF (Ondo)'),
  ETH('0x0e397938C1Aa0680954093495B70A9F5e2249aBa', 'QQQon', 'Invesco QQQ (Ondo)'),
  ETH('0xF3e4872e6a4cF365888D93b6146a2bAA7348F1A4', 'SLVon', 'iShares Silver Trust (Ondo)'),
  ETH('0x8De5D49725550f7b318b2FA0f1B1F118E98E8D0F', 'SGOVon', 'iShares 0-3 Month Treasury (Ondo)'),
  BNB('0xA9eE28C80f960B889dFbd1902055218cBa016F75', 'NVDAon', 'NVIDIA (Ondo)'),
  BNB('0xdABb9afF4cf02f26D2014e4cA9f94aC6fe6572a3', 'GMEon', 'GameStop (Ondo)'),
  BNB('0xeEe9eeE593cB8f7946260B4066CBa7907f40ACFa', 'DISon', 'Disney (Ondo)'),
  BNB('0x995ADd4bA29a628A57930a8a185c62cA044eC090', 'MCDon', "McDonald's (Ondo)"),
  BNB('0x17515B68378d86C38F394c666e79907dA05dcBA9', 'SQQQon', 'ProShares UltraPro Short QQQ (Ondo)'),
  BNB('0x8b872732b07be325a8803CDB480D9d20B6f8d11B', 'SLVon', 'iShares Silver Trust (Ondo)'),
  BNB('0xc008c5F579ec1450F20099c39F587547e27c7523', 'SGOVon', 'iShares 0-3 Month Treasury (Ondo)'),
];

/** The stock tokens on one network, or on every network. Pure. */
export const stocksOn = (chain: ChainId | ''): StockToken[] => STOCKS.filter((s) => chain === '' || s.chain === chain);

/** Most traded first; a stock with no price yet goes last. Pure. */
export function sortStockRows(rows: readonly MarketRow[]): MarketRow[] {
  const v = (n: number | null): number => (n === null ? -1 : n);
  return [...rows].sort((a, b) => (a.priceUsd === null ? 1 : 0) - (b.priceUsd === null ? 1 : 0) || v(b.volume24hUsd) - v(a.volume24hUsd));
}

/** Market rows for the stock tokens on `chain` ('' for every network), most traded first. */
export async function stockRows(chain: ChainId | '', fetchImpl?: typeof fetch): Promise<MarketRow[]> {
  const list = stocksOn(chain).map((s) => ({ chain: s.chain, address: s.address, symbol: s.symbol, name: s.name, icon: null, addedAt: 0 }));
  if (list.length === 0) return [];
  return sortStockRows(await rowsFromFavourites(list, fetchImpl));
}
