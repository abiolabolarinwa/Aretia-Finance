import { describe, expect, it } from 'vitest';
import { checkRelayInstructions, coinShare, makeTicket, readTicket, relayData, RELAY_PROGRAM, splitAmount } from './_crossBuy.js';

const user = 'User1111111111111111111111111111111111111111';
const payer = 'Payer111111111111111111111111111111111111111';
const ix = (keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[], programId = RELAY_PROGRAM) => ({ programId, keys, data: '00' });

describe('one-step buys', () => {
  it('takes every cost out of the amount typed', () => {
    // $100: 0.58% Aretia fee, 2 cents of network fee, the rest buys the token.
    expect(splitAmount(100_000_000n, 58, 20_000n)).toEqual({ fee: 580_000n, network: 20_000n, net: 99_400_000n });
    const s = splitAmount(100_000_000n, 58, 20_000n);
    expect(s.fee + s.network + s.net).toBe(100_000_000n);
  });
  it('accepts only Relay’s program, signed by the person, never naming the fee payer', () => {
    expect(checkRelayInstructions([ix([{ pubkey: user, isSigner: true, isWritable: true }])], user, payer)).toBeNull();
    expect(checkRelayInstructions([ix([{ pubkey: user, isSigner: true, isWritable: true }], 'Other1111111111111111111111111111111111111')], user, payer)).toMatch(/program/);
    expect(checkRelayInstructions([ix([{ pubkey: payer, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: true }])], user, payer)).toMatch(/fee payer/);
    expect(checkRelayInstructions([ix([{ pubkey: 'Someone11111111111111111111111111111111111', isSigner: true, isWritable: true }])], user, payer)).toMatch(/signer/);
    expect(checkRelayInstructions([], user, payer)).not.toBeNull();
  });
  it('tickets pin the message and expire', async () => {
    const msg = new Uint8Array([1, 2, 3]);
    const t = await makeTicket('s', msg, user, '0xabc', 1_000);
    expect((await readTicket('s', t, 500))?.r).toBe('0xabc');
    expect(await readTicket('s', t, 2_000)).toBeNull();
    expect(await readTicket('other', t, 500)).toBeNull();
    expect(await readTicket('s', t.replace(/.$/, (c) => (c === '0' ? '1' : '0')), 500)).toBeNull();
  });
  it('delivers coin only as a small share of the buy', () => {
    expect([coinShare(500_000n, 25_000_000n), coinShare(500_000n, 1_900_000n), coinShare(6_000_000n, 900_000_000n), coinShare(0n, 9n)]).toEqual([500_000n, 0n, 0n, 0n]);
  });
  it('reads Relay’s hex instruction data', () => expect([...relayData('0b9c80')]).toEqual([11, 156, 128]));
});
