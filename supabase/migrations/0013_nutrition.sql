-- Food-description logging with micronutrients + weekly reports + DEXA notes.

alter table dexa_scans add column if not exists note text;

create table if not exists food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  description text not null,
  protein_g numeric(6,1),
  carbs_g numeric(6,1),
  fat_g numeric(6,1),
  calories numeric(7,1),
  micros jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists food_logs_date_idx on food_logs (date);

create table if not exists weekly_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null,
  content text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, week_start)
);

do $$
declare
  t text;
begin
  foreach t in array array['food_logs', 'weekly_reports']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format(
      'create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;
end $$;
