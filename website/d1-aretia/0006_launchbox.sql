-- Launch Box on Cloudflare D1 (binding ARETIA_DB), replacing the old Supabase tables (supabase/migrations 0012 + 0015).
-- Every token made through Aretia Launch, found by the indexer (api/_launchbox.ts, src/swings/launchbox/d1Store.ts), and one cursor
-- row per chain. Public data only (token addresses, names, pools); nothing about a person beyond the creator address on chain.
-- Apply once: npx wrangler d1 execute aretia --remote --file d1-aretia/0006_launchbox.sql

create table if not exists launchbox_tokens (
  key           text    primary key check (length(key) between 8 and 100),
  chain         text    not null check (chain in ('solana', 'bnb', 'ethereum', 'polygon')),
  address       text    not null check (length(address) between 32 and 60),
  name          text    not null default '',
  symbol        text    not null default '',
  decimals      integer check (decimals between 0 and 36),
  supply        text,
  creator       text,
  created_at    integer,
  tx            text,
  source        text    not null check (source in ('factory', 'nonce', 'solana-fee')),
  indexed_at    integer not null,
  pool_dex      text,
  pool_address  text,
  pool_url      text,
  pool_seen_at  integer,
  curve_address text,
  pending       integer not null default 0,
  hidden_at     integer,
  hidden_reason text check (hidden_reason is null or length(hidden_reason) <= 200),
  fail_count    integer not null default 0 check (fail_count >= 0),
  checked_at    integer,
  unique (chain, address)
);
create index if not exists launchbox_tokens_created on launchbox_tokens (created_at desc, indexed_at desc);
create index if not exists launchbox_tokens_chain_key on launchbox_tokens (chain, key);

create table if not exists launchbox_cursors (
  chain      text    primary key check (chain in ('solana', 'bnb', 'ethereum', 'polygon')),
  cursor     text,
  updated_at integer not null,
  stats      text
);
