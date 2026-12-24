import { describe, expect, it } from 'vitest';
import { rowsFromFavourites } from './registryRows';

describe('rowsFromFavourites', () => {
  it("names a token opened from its address alone from its pool's own answer", async () => {
    const mint = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
    const f = async (): Promise<Response> =>
      new Response(JSON.stringify([{ chainId: 'solana', pairAddress: '49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6', baseToken: { address: mint, symbol: 'NVDAx', name: 'NVIDIA xStock' }, quoteToken: { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC' }, priceUsd: '141', liquidity: { usd: 2_400_000 } }]));
    const [row] = await rowsFromFavourites([{ chain: 'solana', address: mint, symbol: '', name: '', icon: null, addedAt: 0 }], f as unknown as typeof fetch, () => 1);
    expect(row).toMatchObject({ symbol: 'NVDAx', name: 'NVIDIA xStock' });
  });

  it('keeps a name it was given', async () => {
    const mint = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
    const f = async (): Promise<Response> => new Response(JSON.stringify([{ chainId: 'solana', pairAddress: '49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6', baseToken: { address: mint, symbol: 'OTHER', name: 'Other' }, quoteToken: { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC' }, liquidity: { usd: 1 } }]));
    const [row] = await rowsFromFavourites([{ chain: 'solana', address: mint, symbol: 'NVDAx', name: 'NVIDIA', icon: null, addedAt: 0 }], f as unknown as typeof fetch, () => 1);
    expect(row?.symbol).toBe('NVDAx');
  });
});
