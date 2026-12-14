-- Favourites kept with the person's Aretia profile (2026-12-14), so they follow the person to every device and wallet without a
-- second sign-in: the profile sign-in (done once to claim an @username) is enough. kind 'token' (chain + token address) or 'perp'
-- (chain 'hyperliquid', address = the market's coin). Read and written only through /api/profile (api/_profiles.ts).
-- Apply once: npx wrangler d1 execute aretia-core --remote --file d1-aretia/0008_profile_favourites.sql

create table if not exists profile_favourites (
  profile_id text    not null references profiles (id),
  kind       text    not null check (kind in ('token', 'perp')),
  chain      text    not null,
  address    text    not null,
  symbol     text    not null default '',
  name       text    not null default '',
  icon       text,
  added_at   integer not null,
  primary key (profile_id, kind, chain, address)
);
create index if not exists profile_favourites_time on profile_favourites (profile_id, added_at desc);
