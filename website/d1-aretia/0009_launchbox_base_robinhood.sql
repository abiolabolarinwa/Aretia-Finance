-- Launch Box: allow Base and Robinhood Chain. SQLite cannot change a check, so both tables are made again and every row is copied.
-- The old tables are kept as *_before_0009; nothing is deleted. Run once, after 0006 (Cloudflare dashboard, D1, aretia-core, Console).

alter table launchbox_tokens rename to launchbox_tokens_before_0009;
alter table launchbox_cursors rename to launchbox_cursors_before_0009;
drop index if exists launchbox_tokens_created;
drop index if exists launchbox_tokens_chain_key;

create table if not exists launchbox_tokens (
  key           text    primary key check (length(key) between 8 and 100),
  chain         text    not null check (chain in ('solana', 'bnb', 'ethereum', 'polygon', 'base', 'robinhood')),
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
  chain      text    primary key check (chain in ('solana', 'bnb', 'ethereum', 'polygon', 'base', 'robinhood')),
  cursor     text,
  updated_at integer not null,
  stats      text
);

insert into launchbox_tokens (key, chain, address, name, symbol, decimals, supply, creator, created_at, tx, source, indexed_at, pool_dex, pool_address, pool_url, pool_seen_at, curve_address, pending, hidden_at, hidden_reason, fail_count, checked_at)
  select key, chain, address, name, symbol, decimals, supply, creator, created_at, tx, source, indexed_at, pool_dex, pool_address, pool_url, pool_seen_at, curve_address, pending, hidden_at, hidden_reason, fail_count, checked_at from launchbox_tokens_before_0009;
insert into launchbox_cursors (chain, cursor, updated_at, stats) select chain, cursor, updated_at, stats from launchbox_cursors_before_0009;
