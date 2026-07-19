-- 'Friends owe me' receivable — same mechanics as 'Parents owe me':
-- mark a fronted charge with the 'Friends owe me' category → adds to the
-- receivable; 'Friends payback' inflows (or approve-to-clear) reduce it.

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  insert into budgets (user_id, category, monthly_limit, behavior)
  values (owner_id, 'Friends owe me', null, 'excluded')
  on conflict (user_id, category) do nothing;

  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata)
  values (owner_id, 'Friends owe me', 'asset', 'manual', 0, null, '{"receivable": "friends", "applied": []}')
  on conflict (user_id, name) do nothing;
end $$;
