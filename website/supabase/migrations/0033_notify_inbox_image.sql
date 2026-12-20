-- Browser alerts show the token's picture, as phone alerts do. Only https addresses are stored (checked by the sender).
alter table public.notify_inbox add column if not exists image text;
notify pgrst, 'reload schema';
