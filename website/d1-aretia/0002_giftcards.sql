-- Aretia GiftCard records on Cloudflare D1 (database aretia-core, after 0001_profiles.sql). Safe to run more than once.
--   wrangler d1 execute aretia-core --remote --file=d1-aretia/0002_giftcards.sql
-- THE CHAIN IS THE RECORD OF MONEY. These rows are an index of it: a status here is written only after the server has read it back
-- from the chain at a confirmed depth (api/_giftChain.ts). Amounts are integer USDC units (6 decimals) stored as text, never floats.

create table if not exists gift_cards (
  id                 text    primary key,             -- the app's id (UUID)
  network            text    not null,                -- solana, ethereum, base, polygon, arbitrum, optimism, avalanche
  chain_gift_id      text,                            -- EVM: the contract's uint256 id; Solana: the u64 id chosen at draft
  chain_address      text,                            -- Solana: the gift record's address (PDA); EVM: the contract
  ref                text    not null unique,         -- 0x + 64 hex: written on-chain with the gift, ties the chain record to this row
  sender_profile     text    not null references profiles (id),
  recipient_profile  text    not null references profiles (id),
  sender_address     text    not null,
  recipient_address  text    not null,
  amount_units       text    not null check (amount_units glob '[0-9]*'),
  theme              text    not null,
  message            text    not null default '',
  expiry             integer not null,                -- unix seconds, as on-chain
  -- draft: made, nothing on-chain yet. funding: a create transaction was reported, not yet confirmed.
  -- pending: funded, waiting for the recipient. Then exactly one of redeemed, declined -> refunded, cancelled, refunded.
  -- failed: the reported transaction failed or never produced this gift.
  status             text    not null default 'draft' check (status in ('draft','funding','pending','redeemed','declined','cancelled','refunded','failed')),
  create_tx          text,
  end_tx             text,
  created_at         integer not null,
  funded_at          integer,
  ended_at           integer,
  updated_at         integer not null,
  recipient_seen_at  integer,
  unique (network, chain_gift_id)
);
create index if not exists gift_cards_sender on gift_cards (sender_profile, created_at desc);
create index if not exists gift_cards_recipient on gift_cards (recipient_profile, created_at desc);
create index if not exists gift_cards_open on gift_cards (status, expiry);

-- Every confirmed change of a gift, once (the unique key makes reprocessing harmless). The history tab reads this.
create table if not exists gift_card_events (
  id        integer primary key autoincrement,
  gift_id   text    not null references gift_cards (id),
  kind      text    not null check (kind in ('created','funded','accepted','declined','cancelled','refunded','expired','failed')),
  tx        text,
  at        integer not null,
  unique (gift_id, kind)
);
create index if not exists gift_card_events_gift on gift_card_events (gift_id);

-- In-app notifications (milestone 6). One row per person per event; the unique key stops duplicates.
create table if not exists gift_card_notifications (
  id          integer primary key autoincrement,
  profile_id  text    not null references profiles (id),
  gift_id     text    not null references gift_cards (id),
  kind        text    not null,
  title       text    not null,
  body        text    not null,
  created_at  integer not null,
  read_at     integer,
  pushed_at   integer,
  unique (profile_id, gift_id, kind)
);
create index if not exists gift_card_notifications_profile on gift_card_notifications (profile_id, created_at desc);
