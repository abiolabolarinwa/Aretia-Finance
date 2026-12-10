import { describe, expect, it } from 'vitest';
import { checkInvite, inviteCode, inviteStatus, isInviteCode } from './_giftInvites';

describe('GiftCard invites', () => {
  it('makes 10-character codes from an unambiguous alphabet', () => {
    const c = inviteCode();
    expect(isInviteCode(c)).toBe(true);
    expect(c).not.toMatch(/[01ilo]/);
    expect(isInviteCode('ABC')).toBe(false);
  });
  it('treats an open or claimed invite past its date as expired', () => {
    expect(inviteStatus({ status: 'open', expires_at: 10 }, 20)).toBe('expired');
    expect(inviteStatus({ status: 'claimed', expires_at: 10 }, 20)).toBe('expired');
    expect(inviteStatus({ status: 'sent', expires_at: 10 }, 20)).toBe('sent');
    expect(inviteStatus({ status: 'open', expires_at: 30 }, 20)).toBe('open');
  });
  it('checks amount, design and message like a gift', () => {
    expect(checkInvite('50000000', 'classic', 'hi', 100_000_000n)).toBeNull();
    expect(checkInvite('500000000', 'classic', '', 100_000_000n)).toMatch(/outside/);
    expect(checkInvite('100000000', 'silver', '', 10_000_000_000n)).toBeNull();
    expect(checkInvite('50000000', 'silver', '', 10_000_000_000n)).toMatch(/Silver/);
    expect(checkInvite('50000000', 'nope', '', 10_000_000_000n)).toMatch(/design/);
    expect(checkInvite('abc', 'classic', '', 10_000_000_000n)).toMatch(/amount/);
  });
});
