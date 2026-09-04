-- Surface per-institution sync failures (e.g. Vanguard ITEM_LOGIN_REQUIRED) so
-- the Connected Banks list can offer Reconnect / Remove instead of a generic
-- "Some failed" note (2026-09-04).
alter table plaid_items add column if not exists last_error text;
alter table plaid_items add column if not exists last_error_at timestamptz;
