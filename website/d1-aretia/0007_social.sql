-- Social posts (stage one, 2026-12-13): short text posts by people with an @username, an optional token tag, likes and reports.
-- Read and written only through the Pages Function /api/social (api/_social.ts). Timestamps are milliseconds since 1970.
-- Apply once: npx wrangler d1 execute aretia-core --remote --file d1-aretia/0007_social.sql

create table if not exists social_posts (
  id            text    primary key,
  profile_id    text    not null references profiles (id),
  body          text    not null check (length(body) between 1 and 280),
  token_chain   text,
  token_address text,
  token_symbol  text,
  created_at    integer not null,
  -- Hidden by an administrator, or automatically once enough different people report it.
  hidden_at     integer,
  hidden_reason text,
  -- Deleted by its author.
  deleted_at    integer
);
create index if not exists social_posts_time on social_posts (created_at desc);
create index if not exists social_posts_author on social_posts (profile_id, created_at desc);

create table if not exists social_likes (
  post_id    text    not null references social_posts (id),
  profile_id text    not null references profiles (id),
  created_at integer not null,
  primary key (post_id, profile_id)
);

create table if not exists social_reports (
  post_id    text    not null references social_posts (id),
  profile_id text    not null references profiles (id),
  reason     text    not null check (reason in ('spam','scam','abuse','other')),
  created_at integer not null,
  primary key (post_id, profile_id)
);
create index if not exists social_reports_time on social_reports (created_at desc);
