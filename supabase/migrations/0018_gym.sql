-- Gym: 6-day split with per-day exercises, set logging, and progressive overload.

create table if not exists gym_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  -- 0=Sunday .. 6=Saturday; the day this slot usually falls on (null = unscheduled)
  default_weekday integer check (default_weekday between 0 and 6),
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists gym_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_id uuid not null references gym_days(id) on delete cascade,
  name text not null,
  muscle_group text,
  target_sets integer not null default 3,
  rep_low integer,
  rep_high integer,
  notes text,
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  -- re-importing notes upserts by name so set history survives
  unique (user_id, day_id, name)
);
create index if not exists gym_exercises_day_idx on gym_exercises (day_id, position);

-- One row per completed set; checking off a set IS logging it.
create table if not exists gym_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references gym_exercises(id) on delete cascade,
  date date not null,
  set_number integer not null,
  weight numeric(6,1) not null default 0,  -- 0 = bodyweight
  reps integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, exercise_id, date, set_number)
);
create index if not exists gym_sets_exercise_date_idx on gym_sets (exercise_id, date);

-- Which split day was picked for a given date (mix & match / missed-day moves).
create table if not exists gym_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  day_id uuid not null references gym_days(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

do $$
declare
  t text;
begin
  foreach t in array array['gym_days', 'gym_exercises', 'gym_sets', 'gym_sessions']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format(
      'create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;
end $$;
