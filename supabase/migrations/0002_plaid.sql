-- Phase 2: Plaid items and transactions.

create table if not exists plaid_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null unique,
  institution_name text,
  access_token_enc text not null,
  sync_cursor text,
  created_at timestamptz not null default now(),
  last_synced timestamptz
);

alter table accounts add column if not exists plaid_item_id uuid references plaid_items(id) on delete cascade;
alter table accounts add column if not exists plaid_account_id text;
create unique index if not exists accounts_plaid_account_idx
  on accounts (plaid_account_id) where plaid_account_id is not null;

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references accounts(id) on delete cascade,
  plaid_transaction_id text not null unique,
  date date not null,
  name text,
  merchant text,
  -- Plaid convention: positive = money out, negative = money in
  amount numeric(12,2) not null,
  plaid_category text,
  budget_category text,
  pending boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists transactions_date_idx on transactions (date);
create index if not exists transactions_budget_idx on transactions (budget_category, date);

do $$
declare
  t text;
begin
  foreach t in array array['plaid_items', 'transactions']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format(
      'create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;
end $$;
