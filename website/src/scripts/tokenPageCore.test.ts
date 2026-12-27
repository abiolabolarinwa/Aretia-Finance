import { describe, expect, it } from 'vitest';
import { parseSwapHash, shortAddress, swapHash, tokenPageHash, tokenPageUrl, tokenShare } from './tokenPageCore';
import { addressCandidates, solanaHitFromMint } from './walletAddressLookup';
import { tokenOpenMode } from './walletNav';

const MINT = 'So11111111111111111111111111111111111111112';
const EVM = '0x4e85bc5bd6f08fa87ceb749372e34226556837e8';

describe('the token share', () => {
  it('is the clean link that opens the token in Markets, on every network, with words that only describe the page', () => {
    const evm = tokenShare('bnb', '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01', 'MEME');
    expect(evm.url).toBe('https://aretiafinance.com/wallet/bnb/0xabcdef0123456789abcdef0123456789abcdef01');
    expect(tokenShare('solana', 'So11111111111111111111111111111111111111112', 'SOL').url).toBe('https://aretiafinance.com/wallet/solana/So11111111111111111111111111111111111111112');
    expect(tokenShare('robinhood', '0x' + 'ab'.repeat(20), 'HOOD').url).toContain('/wallet/robinhood/0x');
    expect(evm.title).toBe('MEME on Aretia');
    expect(evm.text).toMatch(/price, supply and the facts/);
    expect(evm.text).not.toMatch(/buy|moon|guarantee|profit|gain/i);
  });
});

describe('token page address scheme', () => {
  it('builds the link to a token, lower-casing evm', () => {
    expect(tokenPageUrl('solana', MINT)).toBe(`https://aretiafinance.com/token#/solana/${MINT}`);
    expect(tokenPageHash('ethereum', EVM.toUpperCase().replace('0X', '0x'))).toBe(`#/ethereum/${EVM}`);
  });
  it('swap links round-trip and open in swap-page mode', () => {
    expect(swapHash('bnb', EVM)).toBe(`#/swap/bnb/${EVM}`);
    expect(parseSwapHash(swapHash('solana', MINT))).toEqual({ chain: 'solana', address: MINT });
    expect(parseSwapHash('#/swap')).toBeNull();
    expect(parseSwapHash('#/swap/solana/x')).toBeNull();
    expect(tokenOpenMode(swapHash('solana', MINT))).toBe('swap-page');
    expect(tokenOpenMode('#/launch')).toBe('go-to-discover');
  });
  it('shortens', () => expect(shortAddress(MINT)).toBe('So1111…1112'));
});

describe('address lookup', () => {
  it('knows which networks an address can be on', () => {
    expect(addressCandidates(MINT)).toEqual(['solana']);
    expect(addressCandidates(EVM)).toEqual(['bnb', 'ethereum', 'polygon']);
    expect(addressCandidates('hello')).toEqual([]);
    expect(addressCandidates('0x123')).toEqual([]);
  });
  it('names an unnamed mint by its address, and uses on-chain metadata when present', () => {
    expect(solanaHitFromMint(MINT, 9, 1n, null).symbol).toBe('So11…1112');
    expect(solanaHitFromMint(MINT, 9, 1n, { name: 'Leaf', symbol: 'LEAF' })).toMatchObject({ symbol: 'LEAF', name: 'Leaf', decimals: 9, fresh: true });
  });
});

describe('Markets links carry the token address', () => {
  it('builds and reads "#/swings/<chain>/<address>", lower-casing only EVM addresses', async () => {
    const { marketsHash, parseMarketsHash } = await import('./tokenPageCore');
    const sol = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(marketsHash('solana', sol)).toBe(`#/swings/solana/${sol}`);
    expect(parseMarketsHash(`#/swings/solana/${sol}`)).toEqual({ chain: 'solana', address: sol });
    const evm = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
    expect(marketsHash('ethereum', evm)).toBe(`#/swings/ethereum/${evm.toLowerCase()}`);
    expect(parseMarketsHash(`#/swings/ethereum/${evm}`)).toEqual({ chain: 'ethereum', address: evm.toLowerCase() });
  });

  it('ignores plain Markets, other pages and bad addresses, and still counts as Markets', async () => {
    const { parseMarketsHash, isMarketsHash } = await import('./tokenPageCore');
    expect(parseMarketsHash('#/swings')).toBeNull();
    expect(parseMarketsHash('#/swap/solana/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBeNull();
    expect(parseMarketsHash('#/swings/solana/nope')).toBeNull();
    expect(isMarketsHash('#/swings')).toBe(true);
    expect(isMarketsHash('#/swings/solana/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true);
    expect(isMarketsHash('#/favourites')).toBe(false);
  });
});

describe('clean wallet token paths', () => {
  const sol = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const evm = '0x4fae6afd6074f0f39a9fec54061d267fd3776578';

  it('reads "/wallet/<chain>/<address>" as Markets with that token', async () => {
    const { routeHash, walletTokenPath } = await import('./tokenPageCore');
    expect(walletTokenPath('ethereum', evm.toUpperCase().replace('0X', '0x'))).toBe(`/wallet/ethereum/${evm}`);
    expect(routeHash(`/wallet/ethereum/${evm}`, '')).toBe(`#/swings/ethereum/${evm}`);
    expect(routeHash(`/wallet/solana/${sol}`, '')).toBe(`#/swings/solana/${sol}`);
    expect(routeHash(`/wallet/solana/${sol}/`, '#')).toBe(`#/swings/solana/${sol}`);
  });

  it('lets a hash win, and leaves other paths alone', async () => {
    const { routeHash } = await import('./tokenPageCore');
    expect(routeHash(`/wallet/ethereum/${evm}`, '#/send')).toBe('#/send');
    expect(routeHash('/wallet', '#/dashboard')).toBe('#/dashboard');
    expect(routeHash('/wallet', '')).toBe('');
    expect(routeHash('/wallet/app', '')).toBe('');
    expect(routeHash('/wallet/ethereum/nope', '')).toBe('');
    expect(routeHash('/token', '#/solana/x')).toBe('#/solana/x');
  });
});
