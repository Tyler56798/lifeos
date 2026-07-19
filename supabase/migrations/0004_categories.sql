-- Category taxonomy: budgets rows become the category list. behavior:
--   expense  — counts toward monthly expenses (bar only if monthly_limit set)
--   fixed    — flat monthly amount (rent), transactions ignored
--   excluded — classification only (transfers, passthroughs, business, refunds)
--   income   — inflows categorized here auto-log as income_events

alter table budgets alter column monthly_limit drop not null;
alter table budgets add column if not exists behavior text not null default 'expense';
alter table budgets drop constraint if exists budgets_behavior_check;
alter table budgets add constraint budgets_behavior_check
  check (behavior in ('expense', 'fixed', 'excluded', 'income'));
update budgets set behavior = 'fixed' where is_fixed;

alter table transactions add column if not exists refund_status text;
alter table transactions drop constraint if exists transactions_refund_status_check;
alter table transactions add constraint transactions_refund_status_check
  check (refund_status in ('pending', 'refunded'));

-- Learned merchant → category rules (from the review flow)
create table if not exists category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  matcher text not null,
  budget_category text,
  created_at timestamptz not null default now(),
  unique (user_id, matcher)
);
alter table category_rules enable row level security;
drop policy if exists owner_all on category_rules;
create policy owner_all on category_rules for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  insert into budgets (user_id, category, monthly_limit, behavior) values
    (owner_id, 'Living expenses',     null, 'expense'),
    (owner_id, 'Personal',            null, 'expense'),
    (owner_id, 'Car',                 null, 'expense'),
    (owner_id, 'Business (flipping)', null, 'excluded'),
    (owner_id, 'Rent received',       null, 'excluded'),
    (owner_id, 'Friends payback',     null, 'excluded'),
    (owner_id, 'Transfer',            null, 'excluded'),
    (owner_id, 'Refund',              null, 'excluded'),
    (owner_id, 'Flipping income',     null, 'income')
  on conflict (user_id, category) do nothing;

  -- Truck: manual for now (KBB automation decision deferred to Phase 4).
  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata)
  values (owner_id, 'Truck', 'asset', 'manual', 0, 35, '{"note": "update via chat; KBB scrape TBD"}')
  on conflict (user_id, name) do nothing;
end $$;

-- Retroactively reclassify obvious transfers (credit-card payments, internal
-- moves) that were already synced — but never touch rows the owner reviewed.
update transactions
set budget_category = 'Transfer', reviewed = true
where not reviewed
  and (
    plaid_category in ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS')
    or name ~* 'payment thank you|mobile payment|autopay|e-?payment|online payment|ach pmt'
  );
