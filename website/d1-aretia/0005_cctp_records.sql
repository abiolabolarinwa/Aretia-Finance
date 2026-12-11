-- Gas-free perps deposits from Solana (api/_sponsorCctp.ts): the record Circle's program keeps for each deposit, paid for by Aretia's
-- fee payer, closed after 5 days by the daily job (GET /api/sponsor?reclaim=1) so its rent returns. Needs 0004_sponsored_tx.sql first.
-- Apply once: wrangler d1 execute aretia-core --remote --file=d1-aretia/0005_cctp_records.sql
create table if not exists cctp_records (
  event        text    primary key,  -- the record's address
  signature    text    not null,     -- the deposit transaction
  at           integer not null,
  reclaimed_at integer
);
create index if not exists cctp_records_due on cctp_records (reclaimed_at, at);
