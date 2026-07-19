-- Student loan payments as transactions (UAS): marking one applies the
-- amortization step, guarded per-month so the cron and the transaction path
-- never double-apply. Current balance (29,077.41) is already post-July-payment,
-- so July is marked applied.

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
  values (owner_id, 'Student loan payment', null, 'excluded')
  on conflict (user_id, category) do nothing;

  update accounts
  set metadata = metadata || '{"last_applied": "2026-07"}'::jsonb
  where user_id = owner_id and source = 'formula';
end $$;
