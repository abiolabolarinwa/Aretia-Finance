import { describe, expect, it } from 'vitest';
import { invertRows } from './_marketIndexer.js';

describe('invertRows', () => {
  it('prices the pool\'s second token: one over the price, high and low swapped, volume in the first token', () => {
    expect(invertRows([[60, 2, 4, 1, 2, 10]])).toEqual([[60, 0.5, 1, 0.25, 0.5, 5]]);
  });
  it('drops a row with a zero price', () => {
    expect(invertRows([[60, 0, 1, 1, 1, 1]])).toEqual([]);
  });
});
