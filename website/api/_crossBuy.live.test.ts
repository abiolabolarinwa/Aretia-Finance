/**
 * Live check (no money moves): builds a real one-step buy with Relay's live quote for a wallet that holds USDC, with a throwaway key
 * as fee payer, and asks the network to simulate it without checking signatures. Run: npx vitest run api/_crossBuy.live.ts
 * (only when LIVE=1, as it calls Relay and a public Solana node).
 */
import { describe, expect, it } from 'vitest';
import * as web3 from '@solana/web3.js';
import { buildCrossBuy, checkSignedBuy } from './_crossBuy.js';

const RPC = 'https://solana-rpc.publicnode.com';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const rpc = async <T,>(method: string, params: unknown[]): Promise<T> => {
  const r = (await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()) as { result: T; error?: { message: string } };
  if (r.error) throw new Error(r.error.message);
  return r.result;
};

describe.runIf(process.env.LIVE === '1')('one-step buy, live', () => {
  it('builds a buy that the network would run, and refuses a changed one', async () => {
    // Aretia's own fee wallet, which holds USDC from fees (the test only reads; nothing is signed by it).
    const user = process.env.BUYER ?? '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2';
    expect(user).not.toBe('');
    // A public exchange wallet that holds SOL stands in as fee payer: the simulation does not check signatures.
    const payer = { publicKey: new web3.PublicKey(process.env.PAYER ?? '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9') } as web3.Keypair;
    const out = await buildCrossBuy(
      { user, recipient: '0x000000000000000000000000000000000000dEaD', chain: 'ethereum', token: '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984', mint: USDC, units: 2_000_000n },
      { web3, payer, secret: 'test', feeWallet: '2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2', feeBps: 58, networkCharge: 20_000n, rpc, fetchImpl: fetch, now: Date.now() },
    );
    if (!out.ok) throw new Error(out.message);
    console.log('receive', out.receive, 'seconds', out.seconds);
    const sim = await rpc<{ value: { err: unknown; logs: string[] } }>('simulateTransaction', [out.tx, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
    console.log('sim err', JSON.stringify(sim.value.err), (sim.value.logs ?? []).slice(-12).join('\n'));
    // Everything runs: the fee transfer, then Relay's DepositToken; with a test buyer holding under $2 the only failure allowed is
    // Relay's deposit finding too little USDC.
    const logs = (sim.value.logs ?? []).join('\n');
    expect(sim.value.err === null || (logs.includes('Instruction: DepositToken') && logs.includes('insufficient funds'))).toBe(true);
    // A changed transaction is refused even with a valid ticket.
    const tx = web3.VersionedTransaction.deserialize(Uint8Array.from(atob(out.tx), (c) => c.charCodeAt(0)));
    tx.message.recentBlockhash = web3.Keypair.generate().publicKey.toBase58();
    expect((await checkSignedBuy(web3, tx, out.ticket, 'test', payer.publicKey.toBase58(), Date.now())).ok).toBe(false);
  }, 60_000);
});
