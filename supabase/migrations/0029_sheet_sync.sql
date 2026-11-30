-- Plaid -> Google Sheets ("Finance" sheet) sync (2026-11-30).
-- Spec: plaid-to-sheets-cursor-spec.md in the repo root.
--
-- sheet_outbox: transaction deltas captured during the normal Plaid sync and
-- drained to the sheet's Apps Script web app afterwards. Rows are deleted only
-- after the sheet answers ok, so a sheet outage never blocks LifeOS's own sync
-- cursor and nothing is lost (the sheet upserts by transaction_id, so resends
-- are harmless).
create table if not exists sheet_outbox (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  op text not null check (op in ('upsert', 'remove')),
  transaction_id text not null,
  payload jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sheet_outbox_user_id_idx on sheet_outbox (user_id, id);

-- sheet_accounts_sent: Plaid account ids already written to the Balances tab,
-- so accounts that disappear (removed Item, closed account) can be sent as
-- removed_account_ids.
create table if not exists sheet_accounts_sent (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null,
  plaid_item_id uuid,
  last_sent_at timestamptz not null default now(),
  primary key (user_id, account_id)
);

alter table sheet_outbox enable row level security;
alter table sheet_accounts_sent enable row level security;
drop policy if exists owner_all on sheet_outbox;
create policy owner_all on sheet_outbox for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists owner_all on sheet_accounts_sent;
create policy owner_all on sheet_accounts_sent for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
