-- "Parents payback": charges the owner's parents reimburse (prescriptions etc.)
-- Marking a charge with this category adds it to the 'Parents owe me'
-- receivable; the repayment Zelle auto-clears it (they round, so ±$15).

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
  values (owner_id, 'Parents payback', null, 'excluded')
  on conflict (user_id, category) do nothing;

  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata)
  values (owner_id, 'Parents owe me', 'asset', 'manual', 0, null, '{"receivable": "parents", "applied": []}')
  on conflict (user_id, name) do nothing;
end $$;
