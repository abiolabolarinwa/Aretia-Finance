-- Aretia profiles (usernames) on Cloudflare D1 (SQLite): the identity Aretia GiftCard uses to find a recipient. One file, safe to run
-- more than once. Its own database, apart from the game's:
--   wrangler d1 create aretia-core
--   wrangler d1 execute aretia-core --remote --file=d1-aretia/0001_profiles.sql
-- Reachable only from the Pages Function /api/profile. Timestamps are milliseconds since 1970. See docs/ARETIA_GIFTCARD.md.

create table if not exists auth_nonces (
  nonce      text    primary key,
  created_at integer not null,
  expires_at integer not null,
  used_at    integer,
  owner      text
);
create index if not exists auth_nonces_expires on auth_nonces (expires_at);

-- Raising a profile's version ends every older session of it ("sign out everywhere").
create table if not exists profile_sessions (
  profile_id text    primary key,
  version    integer not null default 0 check (version >= 0),
  updated_at integer not null default 0
);

create table if not exists profiles (
  id                  text    primary key,
  -- Lower case, 3-20 of a-z 0-9 _ (src/profile/username.ts). Null until chosen.
  username            text    unique,
  display_name        text,
  created_at          integer not null,
  updated_at          integer not null,
  username_changed_at integer,
  status              text    not null default 'active' check (status in ('active','suspended','closed'))
);

-- Every wallet proven (by a signed sign-in message) to belong to a profile. A wallet belongs to at most one profile.
create table if not exists profile_wallets (
  network      text    not null check (network in ('evm','solana')),
  address_norm text    not null,   -- EVM lower case; Solana as written (base58 is case-sensitive)
  address      text    not null,   -- as the wallet reported it (EVM checksummed), for display
  profile_id   text    not null references profiles (id),
  verified_at  integer not null,
  primary key (network, address_norm)
);
create index if not exists profile_wallets_profile on profile_wallets (profile_id);
