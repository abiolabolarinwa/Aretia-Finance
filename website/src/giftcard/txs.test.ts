import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVM_SELECTORS, evmApprove, evmCreate, evmAction, solCreateData, solActionData, solActionAccounts } from './txs.js';

const artifact = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'contracts-evm', 'AretiaGiftCard.artifact.json'), 'utf8')).gift;

describe('EVM calls match the committed contract', () => {
  it('selectors equal the compiler output', () => {
    const s = artifact.selectors as Record<string, string>;
    expect(EVM_SELECTORS.create).toBe(s['createGiftCard(address,uint256,uint64,bytes32)']);
    expect(EVM_SELECTORS.accept).toBe(s['acceptGiftCard(uint256)']);
    expect(EVM_SELECTORS.decline).toBe(s['declineGiftCard(uint256)']);
    expect(EVM_SELECTORS.cancel).toBe(s['cancelGiftCard(uint256)']);
    expect(EVM_SELECTORS.refund).toBe(s['refundExpiredGift(uint256)']);
    expect(EVM_SELECTORS.approve).toBe('095ea7b3');
  });
  it('encodes create and approve exactly', () => {
    const c = evmCreate('0x' + 'a'.repeat(40), '0x' + 'c'.repeat(40), '0x' + 'b'.repeat(40), 100_000_000n, 1_900_000_000, '0x' + '5e'.repeat(32), 1);
    expect(c.data).toBe('0x' + EVM_SELECTORS.create + '0'.repeat(24) + 'b'.repeat(40) + (100_000_000n).toString(16).padStart(64, '0') + (1_900_000_000).toString(16).padStart(64, '0') + '5e'.repeat(32));
    expect(c.chainId).toBe('0x1');
    const a = evmApprove('0x' + 'a'.repeat(40), '0x' + 'd'.repeat(40), '0x' + 'c'.repeat(40), 5n, 8453);
    expect(a.to).toBe('0x' + 'd'.repeat(40));
    expect(a.data.endsWith('5'.padStart(64, '0'))).toBe(true);
    expect(evmAction('accept', '0x1', '0x2', 7n, 10).data).toBe('0x' + EVM_SELECTORS.accept + '7'.padStart(64, '0'));
  });
});

describe('Solana instructions', () => {
  it('create data is disc + id + amount + expiry + ref (56 + 8 bytes)', async () => {
    const d = await solCreateData(5n, 1_000_000n, 1_900_000_000, '0x' + '07'.repeat(32));
    expect(d.length).toBe(8 + 8 + 8 + 8 + 32);
    expect(new DataView(d.buffer).getBigUint64(8, true)).toBe(5n);
    expect((await solActionData('refund')).length).toBe(8);
  });
  it('decline needs only the recipient and the record', () => {
    expect(solActionAccounts('decline', 'R', 'S', 'M', { gift: 'G', vault: 'V', senderToken: 'ST', recipientToken: 'RT', feeToken: 'FT' })).toEqual([['R', false, true], ['G', true, false]]);
  });
});
