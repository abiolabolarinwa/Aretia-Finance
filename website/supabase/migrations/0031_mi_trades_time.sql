-- An index on trade time, for the indexer's clean-up of old trades (mi_prune_trades, migration 0021).
--
-- mi_prune_trades deletes the oldest trades past the retention (MI_TRADE_RETENTION_DAYS) in batches: "where time < X order by time limit N".
-- No index started with time, so every batch read and sorted the whole trades table. The worker runs it for each network on every pass,
-- several at once, which kept the data server's database at full CPU (2026-12-04) and made the site's list reads wait 7-10 seconds.

create index if not exists mi_trades_time on public.mi_trades (time);

analyze public.mi_trades;
