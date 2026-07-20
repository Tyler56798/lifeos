-- Phase 5 completion: water tracking, task commitments, push subscriptions, nag state.

-- Small per-user key/value settings (water bottle size, water goal, quiet hours, ...).
create table if not exists user_settings (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Each row is one drink event (usually one finished bottle).
create table if not exists water_intake (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  amount_oz numeric(6,1) not null,
  label text,
  created_at timestamptz not null default now()
);
create index if not exists water_intake_date_idx on water_intake (user_id, date);

-- A spoken promise: "Saturday by 5". kept = completed before the committed time;
-- missed = the committed time passed while still active (a broken promise, marked
-- by the nag cron or on late completion); rescheduled = replaced before it was due.
create table if not exists task_commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  committed_for timestamptz not null,
  status text not null default 'active'
    check (status in ('active', 'kept', 'missed', 'rescheduled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists task_commitments_task_idx on task_commitments (task_id, status);

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- Rate-limit / escalation memory for the nag engine. target_key embeds the date
-- for daily nags ('supp-am:2026-07-20', 'water:2026-07-20') and is the bare task
-- uuid for task nags.
create table if not exists nag_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  target_key text not null,
  level integer not null default 0,
  last_sent_at timestamptz not null default now(),
  primary key (user_id, kind, target_key)
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'user_settings', 'water_intake', 'task_commitments', 'push_subscriptions', 'nag_state'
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
