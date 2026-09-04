-- Refund lifecycle (2026-09-04): allow "cancelled" (owner decided not to
-- chase it). "Refund" becomes an expense-behavior category so a charge filed
-- there counts as spending until its credit posts — the matched credit is a
-- negative amount in the same category and nets it to zero.
alter table transactions drop constraint if exists transactions_refund_status_check;
alter table transactions add constraint transactions_refund_status_check
  check (refund_status in ('pending', 'refunded', 'cancelled'));

update budgets set behavior = 'expense' where category = 'Refund';
