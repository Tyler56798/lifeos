-- Phase 4: health & fitness — metrics, macros, workouts, Oura, labs, DEXA.

create table if not exists health_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,   -- weight | blood_pressure_sys | blood_pressure_dia | resting_hr | ...
  value numeric(10,2) not null,
  unit text not null,
  date date not null,
  created_at timestamptz not null default now()
);
create index if not exists health_metrics_type_date_idx on health_metrics (type, date);

create table if not exists macros (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  protein_g numeric(6,1),
  carbs_g numeric(6,1),
  fat_g numeric(6,1),
  calories numeric(7,1),
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

create table if not exists workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  type text not null,
  detail text,
  created_at timestamptz not null default now()
);

create table if not exists oura_daily (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  readiness integer,
  sleep_score integer,
  hrv numeric(6,1),
  resting_hr numeric(5,1),
  total_sleep_hours numeric(4,2),
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

create table if not exists oura_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_token_enc text not null,
  refresh_token_enc text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists blood_panels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date,
  file_ref text not null,
  extracted_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists dexa_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date,
  body_fat_pct numeric(4,1),
  lean_mass_lb numeric(6,1),
  fat_mass_lb numeric(6,1),
  file_ref text not null,
  created_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'health_metrics', 'macros', 'workouts', 'oura_daily', 'oura_tokens',
    'blood_panels', 'dexa_scans'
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

-- Private bucket for uploaded lab/DEXA PDFs (no public access, no anon
-- policies — server routes use the service role).
insert into storage.buckets (id, name, public)
values ('health-docs', 'health-docs', false)
on conflict (id) do nothing;
