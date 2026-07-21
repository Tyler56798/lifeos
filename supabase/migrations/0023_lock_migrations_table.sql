-- Supabase security advisor (2026-07-20): _migrations had no RLS, making it
-- readable/writable via the anon key. No policies = nobody but the service
-- role / table owner touches it; the migration runner connects as postgres
-- and is unaffected.

alter table _migrations enable row level security;
revoke all on _migrations from anon, authenticated;
