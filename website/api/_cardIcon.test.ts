import { describe, expect, it } from 'vitest';
import { iconUrlAllowed } from './_cardIcon';

describe('card icon address check', () => {
  it('takes https pictures on named hosts', () => {
    expect(iconUrlAllowed('https://cdn.dexscreener.com/cms/images/abc?width=800')?.hostname).toBe('cdn.dexscreener.com');
  });
  it('turns away other schemes, IP addresses, local names and logins', () => {
    for (const u of ['http://cdn.example.com/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://localhost/a.png', 'https://box.internal/a', 'https://u:p@cdn.example.com/a', 'https://cdn.example.com:8443/a', 'javascript:alert(1)', null]) expect(iconUrlAllowed(u)).toBeNull();
  });
});
