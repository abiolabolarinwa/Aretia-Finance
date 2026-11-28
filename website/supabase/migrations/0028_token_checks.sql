-- The Aretia check: a lemon-green check mark beside a token's name, given and taken away by the Aretia owner only (owner admin page).
-- Never bought: there is no price, payment or request form, and no list or ranking reads this table to order anything.
--
-- Access: row level security is on. Anyone may read which tokens carry the check and since when; who gave it and the owner's note are
-- never public. Nobody but the server (service role) can write. Safe to run more than once.

create table if not exists public.token_checks (
  chain      text   not null check (chain in ('solana','ethereum','bnb','polygon','base','robinhood')),
  address    text   not null check ((chain = 'solana' and address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$') or (chain <> 'solana' and address ~ '^0x[0-9a-f]{40}$')),
  granted_at bigint not null,  -- ms
  granted_by text   not null,
  note       text   check (note is null or char_length(note) <= 300),
  primary key (chain, address)
);

alter table public.token_checks enable row level security;
drop policy if exists token_checks_public_read on public.token_checks;
create policy token_checks_public_read on public.token_checks for select to anon, authenticated using (true);
revoke all on public.token_checks from anon, authenticated;
grant select (chain, address, granted_at) on public.token_checks to anon, authenticated;

notify pgrst, 'reload schema';
