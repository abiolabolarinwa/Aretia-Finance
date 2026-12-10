import { describe, expect, it } from 'vitest';
import { checkActivity } from './_recordVerify';

const node = (result: unknown) => (async () => new Response(JSON.stringify({ result }))) as unknown as typeof fetch;
const A = '0x' + 'a'.repeat(40);
const H = '0x' + '1'.repeat(64);

describe('record on-chain check', () => {
  it('EVM: ok only when it succeeded and this address sent it', async () => {
    expect(await checkActivity(node({ status: '0x1', from: A.toUpperCase().replace('0X', '0x') }), { chain: 'ethereum', tx: H, address: A, network: 'evm' })).toBe('ok');
    expect(await checkActivity(node({ status: '0x0', from: A }), { chain: 'ethereum', tx: H, address: A, network: 'evm' })).toBe('no');
    expect(await checkActivity(node({ status: '0x1', from: '0x' + 'b'.repeat(40) }), { chain: 'ethereum', tx: H, address: A, network: 'evm' })).toBe('no');
    expect(await checkActivity(node(null), { chain: 'polygon', tx: H, address: A, network: 'evm' })).toBe('pending');
  });
  it('Solana: ok only when this address signed it and it did not fail', async () => {
    const S = '9KnvxKTxH6Lw9yYbJqM8vJ3gLpCq7QbUjWm2A7tPZr5F';
    const tx = (signer: string, err: unknown) => node({ meta: { err }, transaction: { message: { accountKeys: [{ pubkey: signer, signer: true }] } } });
    expect(await checkActivity(tx(S, null), { chain: 'solana', tx: 'x', address: S, network: 'solana' })).toBe('ok');
    expect(await checkActivity(tx('other', null), { chain: 'solana', tx: 'x', address: S, network: 'solana' })).toBe('no');
    expect(await checkActivity(tx(S, { InstructionError: [] }), { chain: 'solana', tx: 'x', address: S, network: 'solana' })).toBe('no');
  });
  it('perps: needs a real order id', async () => {
    expect(await checkActivity((async () => new Response('{"status":"order"}')) as unknown as typeof fetch, { chain: 'hyperliquid-mainnet', tx: 'hl-12345', address: A, network: 'evm' })).toBe('ok');
    expect(await checkActivity(node(null), { chain: 'hyperliquid-mainnet', tx: 'hl-1765000000000', address: A, network: 'evm' })).toBe('no');
  });
  it('unknown chains are refused', async () => {
    expect(await checkActivity(node(null), { chain: 'mars', tx: H, address: A, network: 'evm' })).toBe('no');
  });
});
