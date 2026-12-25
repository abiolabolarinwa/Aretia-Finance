import { describe, expect, it } from 'vitest';
import { amountOf, checkRecipient, tokenText } from './walletPaySend';

const SOL = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const EVM = '0x52908400098527886E0F7030069857D2E4169EE7';

describe('the live recipient check on phones', () => {
  it('says nothing for an empty box', () => {
    expect(checkRecipient('  ', 'solana', [], [])).toEqual({ tone: 'none', text: '' });
  });
  it('refuses your own address, in any letter case', () => {
    expect(checkRecipient(EVM.toLowerCase(), 'ethereum', ['', EVM], []).tone).toBe('bad');
  });
  it('flags a wrong address for the network', () => {
    expect(checkRecipient(SOL, 'ethereum', [], []).tone).toBe('bad');
    expect(checkRecipient(EVM, 'solana', [], []).tone).toBe('bad');
  });
  it('accepts a .sns name on Solana and leaves its address to Review', () => {
    expect(checkRecipient('bonfida.sns', 'solana', [], []).tone).toBe('ok');
    // .sol names are refused at Review, so they must not look fine here.
    expect(checkRecipient('bonfida.sol', 'solana', [], []).tone).toBe('bad');
  });
  it('accepts an @username and an email on any network, as Pay looks them up at Review', () => {
    expect(checkRecipient('@ada_99', 'solana', [], []).tone).toBe('ok');
    expect(checkRecipient('@ada_99', 'ethereum', [], []).tone).toBe('ok');
    expect(checkRecipient('ada@example.com', 'polygon', [], []).tone).toBe('ok');
    expect(checkRecipient('@a', 'solana', [], []).tone).toBe('bad');
  });
  it('marks a new recipient as a warning and a saved one as fine', () => {
    expect(checkRecipient(SOL, 'solana', [], []).tone).toBe('warn');
    expect(checkRecipient(SOL, 'solana', [], [SOL]).tone).toBe('ok');
  });
});

describe('amounts', () => {
  it('reads a typed amount', () => {
    expect(amountOf('1,250.5')).toBe(1250.5);
    expect(amountOf('.5')).toBe(0.5);
    expect(amountOf('2.')).toBe(2);
    expect(amountOf('abc')).toBeNull();
    expect(amountOf('')).toBeNull();
  });
  it('writes a share of a balance without trailing zeros or exponents', () => {
    expect(tokenText(2.5 * 0.25, 9)).toBe('0.625');
    expect(tokenText(1e-7, 9)).toBe('0.0000001');
    expect(tokenText(10, 6)).toBe('10');
    expect(tokenText(0)).toBe('0');
  });
});

describe('the wrong-network guard', () => {
  const sol = 'So11111111111111111111111111111111111111112';
  const evm = '0x' + 'ab'.repeat(20);
  it('names the network that would work when the address family is wrong', () => {
    expect(checkRecipient(sol, 'base', [], [])).toMatchObject({ tone: 'bad', text: expect.stringMatching(/Solana address.*Switch the network to Solana/) });
    expect(checkRecipient(evm, 'solana', [], [])).toMatchObject({ tone: 'bad', text: expect.stringMatching(/0x.*Switch to/) });
  });
  it('stops Bitcoin and Tron addresses, which Aretia never sends to', () => {
    expect(checkRecipient('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'base', [], []).text).toMatch(/Bitcoin address/);
    expect(checkRecipient('TJYeasTPa6gpEEfYqNQ5uhm3gFqJr3hW4d', 'solana', [], []).text).toMatch(/Tron address/);
  });
  it('still accepts the right address for the network', () => {
    expect(checkRecipient(sol, 'solana', [], []).tone).toBe('warn');
    expect(checkRecipient(evm, 'base', [], []).tone).toBe('warn');
  });
});
