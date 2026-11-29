import { describe, expect, it } from 'vitest';
import { avatarHues, sidebarGroups } from './walletSidebar';

describe('the phone sidebar', () => {
  it('gives the same wallet the same avatar colours, and different wallets different ones', () => {
    const a = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
    expect(avatarHues(a)).toEqual(avatarHues(a));
    expect(avatarHues(a)).not.toEqual(avatarHues('0x52908400098527886E0F7030069857D2E4169EE7'));
    for (const h of avatarHues(a)) expect(h).toBeGreaterThanOrEqual(0);
  });

  it('lists every place, each with a title and a line saying what it is for', () => {
    const items = sidebarGroups().flatMap(([, list]) => list);
    expect(items.map((i) => i.title)).toEqual(expect.arrayContaining(['Home', 'Pay', 'Markets', 'Favourites', 'Launch Box', 'Launch a token', 'Promote your token', 'Shield', 'Radar', 'Activity', 'Referrals', 'Settings']));
    for (const i of items) expect(i.sub.length).toBeGreaterThan(10);
  });

  it('leaves Radar and Shield out of the phone app, and keeps the rest', () => {
    const groups = sidebarGroups(true);
    const titles = groups.flatMap(([, list]) => list.map((i) => i.title));
    expect(titles).not.toContain('Radar');
    expect(titles).not.toContain('Shield');
    expect(titles).toEqual(expect.arrayContaining(['Home', 'Markets', 'Activity', 'Referrals', 'Settings']));
    expect(groups.map(([t]) => t)).toContain('History');
  });
});
