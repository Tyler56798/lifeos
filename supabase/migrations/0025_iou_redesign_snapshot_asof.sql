-- IOU redesign (2026-09-04, owner request):
--   * Fronted charges count IN FULL as expenses the month they happen; a
--     repayment inflow categorized as a payback category REDUCES expenses the
--     month it arrives. Splits only track who owes what.
--   * "Parents payback" was doing double duty (charge + repayment). New
--     "Parents owe me" charge category mirrors "Friends owe me".
--   * Clearing is a manual click (transactions.iou_settled_at) — no amount
--     matching. Receivable account balances are DERIVED from unsettled items.
-- Net-worth snapshots gain as_of (the ET calendar day the row represents) so
-- the 00:10 ET nightly capture lands on the day it closes, not the next one.

alter table budgets drop constraint if exists budgets_behavior_check;
alter table budgets add constraint budgets_behavior_check
  check (behavior in ('expense', 'fixed', 'excluded', 'income', 'iou_charge', 'iou_payback'));

insert into budgets (user_id, category, monthly_limit, behavior)
select user_id, 'Parents owe me', null, 'iou_charge'
from budgets where category = 'Parents payback'
on conflict (user_id, category) do nothing;

update budgets set behavior = 'iou_charge'  where category in ('Friends owe me', 'Parents owe me');
update budgets set behavior = 'iou_payback' where category in ('Friends payback', 'Parents payback');

-- Charges previously filed under the repayment category are charges.
update transactions set budget_category = 'Parents owe me'
where budget_category = 'Parents payback' and amount > 0;

alter table transactions add column if not exists iou_settled_at timestamptz;

-- Snapshot day: ET date of (captured_at - 3h). Nightly rows at 04:10 UTC
-- (00:10 ET) map to the previous day; imported month-end rows at 12:00 UTC and
-- daytime manual rows keep their day.
alter table net_worth_snapshots add column if not exists as_of date;
update net_worth_snapshots
set as_of = ((captured_at at time zone 'America/New_York') - interval '3 hours')::date
where as_of is null;
-- One row per user-day (keep the latest capture).
delete from net_worth_snapshots n
using net_worth_snapshots m
where n.user_id = m.user_id and n.as_of = m.as_of and n.captured_at < m.captured_at;
alter table net_worth_snapshots alter column as_of set not null;
create unique index if not exists net_worth_snapshots_user_asof_idx
  on net_worth_snapshots (user_id, as_of);

-- Push: when a device last re-registered its subscription (silent reconcile
-- on every app open), so a dead device is visible.
alter table push_subscriptions add column if not exists last_seen_at timestamptz not null default now();
