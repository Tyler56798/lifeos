-- Phase 1: accounts, snapshots, tasks, feature requests, chat, budgets, goals.
-- Idempotent: safe to run more than once.

create extension if not exists pgcrypto;

-- ============ Tables ============

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('asset', 'liability')),
  source text not null check (source in ('manual', 'formula', 'plaid', 'kbb')),
  current_value numeric(14,2) not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  is_stale_after_days integer,
  last_updated timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists account_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  value numeric(14,2) not null,
  captured_at timestamptz not null default now()
);
create index if not exists account_snapshots_account_idx
  on account_snapshots (account_id, captured_at);

create table if not exists net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  total_assets numeric(14,2) not null,
  total_liabilities numeric(14,2) not null,
  net_worth numeric(14,2) not null,
  captured_at timestamptz not null default now()
);
create index if not exists net_worth_snapshots_captured_idx
  on net_worth_snapshots (captured_at);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  reason text,
  priority text not null default 'med' check (priority in ('high', 'med', 'low')),
  status text not null default 'open' check (status in ('open', 'committed', 'done')),
  deadline timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists feature_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  detail text,
  priority text not null default 'med' check (priority in ('high', 'med', 'low')),
  status text not null default 'open' check (status in ('open', 'done', 'rejected')),
  created_at timestamptz not null default now()
);

create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_created_idx
  on chat_messages (created_at);

create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  monthly_limit numeric(10,2) not null,
  unique (user_id, category)
);

create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('net_worth', 'monthly_income')),
  target_value numeric(14,2) not null,
  target_date date,
  created_at timestamptz not null default now(),
  unique (user_id, kind)
);

create table if not exists income_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  amount numeric(12,2) not null,
  source text not null,
  created_at timestamptz not null default now()
);

-- ============ Row-Level Security ============

do $$
declare
  t text;
begin
  foreach t in array array[
    'accounts', 'account_snapshots', 'net_worth_snapshots', 'tasks',
    'feature_requests', 'chat_messages', 'budgets', 'goals', 'income_events'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format(
      'create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;
end $$;

-- ============ Seed data (owner values as of 2026-07-19) ============

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;

  if owner_id is null then
    raise exception 'Owner user not found in auth.users — create the account in Supabase Auth first.';
  end if;

  insert into accounts (user_id, name, type, source, current_value, is_stale_after_days, metadata) values
    (owner_id, 'Boat',                          'asset',     'manual',  350.00,   30, '{}'),
    (owner_id, 'Cash on hand',                  'asset',     'manual',  0.00,     30, '{}'),
    (owner_id, 'Popup Bagels (franchise)',      'asset',     'manual',  10725.00, 30, '{"note": "tracked at cost basis"}'),
    (owner_id, 'Flipping: PC',                  'asset',     'manual',  800.00,   30, '{}'),
    (owner_id, 'Flipping: side table/TV stand', 'asset',     'manual',  200.00,   30, '{}'),
    (owner_id, 'Flipping: Pottery Barn dresser','asset',     'manual',  200.00,   30, '{}'),
    (owner_id, 'Flipping: bar cart',            'asset',     'manual',  30.00,    30, '{}'),
    (owner_id, 'Flipping: glass bathroom shelving', 'asset', 'manual',  30.00,    30, '{}'),
    (owner_id, 'Last month''s rent',            'asset',     'manual',  1034.00,  30, '{}'),
    (owner_id, 'Student loan (College Avenue)', 'liability', 'formula', 29077.41, null,
      '{"apr": 0.0379, "monthly_payment": 357.45, "payment_day": 5, "last_applied": null}')
  on conflict (user_id, name) do nothing;

  insert into budgets (user_id, category, monthly_limit) values
    (owner_id, 'Rent',          1034.00),
    (owner_id, 'Food',          650.00),
    (owner_id, 'Subscriptions', 30.00)
  on conflict (user_id, category) do nothing;

  insert into goals (user_id, kind, target_value, target_date) values
    (owner_id, 'net_worth',      100000.00, '2027-05-31'),
    (owner_id, 'monthly_income', 10000.00,  '2027-05-31')
  on conflict (user_id, kind) do nothing;
end $$;
