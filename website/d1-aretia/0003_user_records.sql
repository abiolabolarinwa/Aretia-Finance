-- Aretia user records (owner decision 2026-12-09): email, wallet addresses, transaction activity and coarse location (country/city
-- from Cloudflare's request data; no GPS, no prompt). Letters and numbers only. Private to the server: written by /api/record, which
-- has NO read operation. Read only by an admin through the Cloudflare dashboard or wrangler, e.g.
--   wrangler d1 execute aretia-core --remote --command "select * from user_wallets order by last_seen desc limit 50"
-- Apply: wrangler d1 execute aretia-core --remote --file=d1-aretia/0003_user_records.sql   (safe to run more than once)

create table if not exists user_wallets (
  address     text    not null,
  network     text    not null check (network in ('evm','solana')),
  email       text,             -- only stored when Privy confirms this email's wallet IS this address
  country     text,             -- ISO code, e.g. NG
  region      text,
  city        text,
  first_seen  integer not null,
  last_seen   integer not null,
  primary key (address, network)
);
create index if not exists user_wallets_email on user_wallets (email);

create table if not exists user_activity (
  id          text    primary key,  -- network:tx
  address     text    not null,
  network     text    not null,
  chain       text    not null,
  kind        text    not null,     -- swap, send, ...
  tx          text    not null,
  token_in    text,
  token_out   text,
  amount_in   text,
  amount_out  text,
  country     text,
  city        text,
  at          integer not null
);
create index if not exists user_activity_address on user_activity (address, at);
