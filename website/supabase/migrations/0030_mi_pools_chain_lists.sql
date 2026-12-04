-- Indexes for the per-network Markets lists (src/swings/mi/marketList.ts), which Discover's board reads one network at a time.
--
-- "All" orders a network's active pools by last trade, then liquidity (sqlPath, kind 'liquidity'). No index covered that order for one
-- network, so Postgres sorted every active pool of the network on each read: Ethereum's took over the API's 12-second limit and its column
-- came back empty (2026-12-04). Trending and Top order one network by 24-hour volume; the old volume index has no network in it.
-- Both are partial on what every list filters by (state active, not paused), so they stay small.

create index if not exists mi_pools_chain_recent on public.mi_pools (chain, last_trade_at desc nulls last, liquidity_usd desc nulls last, key desc)
  where state = 'active' and paused = false;
create index if not exists mi_pools_chain_volume on public.mi_pools (chain, vol24_usd desc nulls last, key desc)
  where state = 'active' and paused = false;

analyze public.mi_pools;
