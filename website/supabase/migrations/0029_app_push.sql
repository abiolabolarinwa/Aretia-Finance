-- Phone notifications for the Android/iPhone app (Firebase Cloud Messaging), and the choice of which tokens price alerts follow.
--
-- notify_channels: a third kind, 'fcm', whose ref is the phone's Firebase registration token (the app sends it after the person turns
-- phone alerts on). Like the other kinds it belongs to one wallet and is removed when Firebase says the phone is gone.
-- notify_prefs: favourites / bought, both on by default. "bought" means the tokens in the wallet's own saved swaps (user_trades),
-- which exist only for people who chose to save their swaps to their wallet.

alter table public.notify_channels drop constraint if exists notify_channels_kind_check;
alter table public.notify_channels add constraint notify_channels_kind_check check (kind in ('telegram', 'webpush', 'fcm'));

alter table public.notify_prefs add column if not exists favourites boolean not null default true;
alter table public.notify_prefs add column if not exists bought boolean not null default true;
