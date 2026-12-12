-- Token pictures kept by the index itself (owner 2026-12-12: no outside service in the visitor's browser for logos). Safe to run more than once.
--
-- logo_url: the token's picture, found by the indexer's logo refresher. Solana: the image named in the token's own metadata on the chain
--   (Metaplex or Token-2022). EVM: the open token lists (EVM tokens keep no picture on the chain). Null when none was found.
-- logo_at: ms when that was last attempted (null: never), so the refresher works through the never-tried first and retries after a while.
alter table public.mi_tokens add column if not exists logo_url text;
alter table public.mi_tokens add column if not exists logo_at bigint;
create index if not exists mi_tokens_logo_at on public.mi_tokens (chain, logo_at nulls first);

-- PostgREST caches the schema: ask it to reload so the new columns can be selected at once.
notify pgrst, 'reload schema';
