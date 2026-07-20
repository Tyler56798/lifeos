-- 'I owe roommate' payable — mirror of the receivables: splitting an income
-- inflow (couch sold on Venmo, half is his) adds the roommate's cut here;
-- the outgoing Zelle/Venmo that pays him back reconciles it.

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
  values (owner_id, 'Roommate payback', null, 'excluded')
  on conflict (user_id, category) do nothing;

  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata)
  values (owner_id, 'I owe roommate', 'liability', 'manual', 0, null, '{"payable": "roommate", "applied": []}')
  on conflict (user_id, name) do nothing;
end $$;
