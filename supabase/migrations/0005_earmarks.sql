-- Earmarks: money already committed (rent check mailed, not yet cashed) held
-- as a liability so net worth excludes it. metadata.auto_clear lets the Plaid
-- sync zero it automatically when the matching withdrawal posts.

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata)
  values (
    owner_id,
    'Earmarked: Rent check',
    'liability',
    'manual',
    3100.00,
    null,
    '{"auto_clear": {"pattern": "check", "amount": 3100, "tolerance": 5, "category": "Rent"}}'
  )
  on conflict (user_id, name) do update
    set current_value = excluded.current_value,
        metadata = excluded.metadata,
        last_updated = now();
end $$;
