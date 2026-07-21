-- Phase 6: daily log for correlation inputs (alcohol etc.).

create table if not exists daily_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  drank_alcohol boolean,
  drinks integer,
  notes text,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

do $$
begin
  execute 'alter table daily_log enable row level security';
  execute 'drop policy if exists owner_all on daily_log';
  execute 'create policy owner_all on daily_log for all using (user_id = auth.uid()) with check (user_id = auth.uid())';
end $$;
