import { describe, expect, it } from 'vitest';
import { suggestUsername } from './onboard';

describe('suggestUsername', () => {
  it('turns the first part of an email into a valid username', () => {
    expect(suggestUsername('Abiola.Bolarinwa95')).toBe('abiola_bolarinwa95');
    expect(suggestUsername('jo')).toBe('');
    expect(suggestUsername('12345')).toBe('');
    expect(suggestUsername('aretia.team')).toBe('');
    expect(suggestUsername(null)).toBe('');
    expect(suggestUsername('a-very-long-email-name-indeed')).toHaveLength(20);
  });
});
