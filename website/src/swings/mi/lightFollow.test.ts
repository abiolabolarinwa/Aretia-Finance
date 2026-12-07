import { describe, expect, it } from 'vitest';
import { LIGHT_FOLLOW } from './runner.js';
import { chainConfig } from './chains.js';

describe('BNB follows few pools by default', () => {
  it('follows a few busy pools on BNB and reads short block ranges', () => {
    expect(LIGHT_FOLLOW.bnb).toEqual({ newest: 10, recent: 20 });
    expect(chainConfig('bnb').maxRange).toBe(250);
    expect(LIGHT_FOLLOW.ethereum).toBeUndefined();
  });
});
