-- Gas-free Solana trades (api/_sponsor.ts): every transaction Aretia's fee payer paid for, for the per-wallet and daily caps and the
-- owner's books. Apply once: wrangler d1 execute aretia-core --remote --file=d1-aretia/0004_sponsored_tx.sql
create table if not exists sponsored_tx (
  signature  text    primary key,
  user       text    not null,
  lamports   integer not null,   -- what the fee payer spent (fee + rent)
  paid_units text    not null,   -- what the user paid back, in 6-decimal USDC/USDT units
  paid_mint  text,
  at         integer not null
);
create index if not exists sponsored_tx_at on sponsored_tx (at);
create index if not exists sponsored_tx_user on sponsored_tx (user, at);
