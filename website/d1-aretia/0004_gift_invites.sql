-- Aretia GiftCard invites: a gift promised to someone who is not on Aretia yet. Nothing is locked on-chain and no money moves when an
-- invite is made. The friend opens the link, creates a wallet and a username, and claims the invite; the sender is then shown
-- "@friend joined" and sends the real gift (the normal on-chain flow) to that username. Safe to run more than once:
--   wrangler d1 execute aretia-core --remote --file=d1-aretia/0004_gift_invites.sql
create table if not exists gift_invites (
  code            text    primary key,                 -- 10 letters/digits, the link's secret part
  sender_profile  text    not null references profiles (id),
  amount_units    text    not null check (amount_units glob '[0-9]*'),
  theme           text    not null,
  message         text    not null default '',
  -- open: link shared, nobody has claimed it. claimed: a new Aretia user claimed it, waiting for the sender to send.
  -- sent: the sender sent the real gift. cancelled: the sender withdrew it. Expiry is derived from expires_at.
  status          text    not null default 'open' check (status in ('open','claimed','sent','cancelled')),
  claimed_profile text    references profiles (id),
  gift_id         text,
  created_at      integer not null,
  expires_at      integer not null,
  claimed_at      integer,
  updated_at      integer not null
);
create index if not exists gift_invites_sender on gift_invites (sender_profile, created_at desc);
create index if not exists gift_invites_claimed on gift_invites (claimed_profile);
