import { describe, expect, it } from 'vitest';
import { friendlyBlocker } from './walletFriendly.js';

describe('friendlyBlocker', () => {
  it('turns a program error into plain words', () => {
    expect(friendlyBlocker('The network would reject this swap: Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA failed: custom program error: 0x1')).toMatch(/balance is too small/);
    expect(friendlyBlocker('The network would reject this swap: execution reverted')).toMatch(/cannot go through/);
  });
  it('leaves plain messages alone', () => {
    expect(friendlyBlocker('Tick the box to continue.')).toBe('Tick the box to continue.');
  });
});
