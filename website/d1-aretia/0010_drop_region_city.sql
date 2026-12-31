-- Aretia keeps only the country (owner 2026-12-31): clear the regions and cities stored before. This cannot be undone.
-- The empty columns stay, so nothing that reads the tables breaks. Run once (Cloudflare dashboard, D1, aretia-core, Console).
update user_wallets set region = null, city = null where region is not null or city is not null;
update user_activity set city = null where city is not null;
