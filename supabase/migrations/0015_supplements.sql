-- Phase 5 core: compounds & supplements with schedules and cycles.

create table if not exists compounds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'compound' check (kind in ('compound', 'supplement')),
  dose numeric(8,2),
  unit text,
  timing text,          -- 'AM/PM split', 'night', 'breakfast + dinner', 'morning'
  schedule text not null default 'daily' check (schedule in ('daily', 'weekdays')),
  cycle_weeks_on integer,
  cycle_weeks_off integer,
  cycle_started date,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists supplement_intake (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  compound_id uuid not null references compounds(id) on delete cascade,
  date date not null,
  dose numeric(8,2),
  unit text,
  created_at timestamptz not null default now()
);
create index if not exists supplement_intake_date_idx on supplement_intake (compound_id, date);

do $$
declare
  t text;
  owner_id uuid;
begin
  foreach t in array array['compounds', 'supplement_intake']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format(
      'create policy owner_all on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;

  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  -- Owner's stack (2026-07-19)
  insert into compounds (user_id, name, kind, dose, unit, timing, schedule, cycle_weeks_on, cycle_weeks_off, cycle_started, notes) values
    (owner_id, 'Ibutamoren (MK-677)', 'compound', 25,   'mg', 'AM/PM split',        'daily',    8, 2, '2026-07-15', 'started 2026-07-15'),
    (owner_id, 'Bromantane',          'compound', 100,  'mg', 'morning',            'weekdays', null, null, null, 'restarted 2026-07-19 (Sunday), weekdays only going forward'),
    (owner_id, 'Modafinil',           'compound', 100,  'mg', 'morning',            'weekdays', null, null, null, 'prescription'),
    (owner_id, 'Accutane',            'compound', 30,   'mg', null,                 'daily',    null, null, null, null),
    (owner_id, 'Minoxidil (oral)',    'compound', 2.5,  'mg', null,                 'daily',    null, null, null, null),
    (owner_id, 'Magnesium L-Threonate', 'supplement', 3, 'capsules', 'night',       'daily',    null, null, null, 'sleep'),
    (owner_id, 'Glycine',             'supplement', 3000, 'mg', 'night',            'daily',    null, null, null, 'sleep — 3 × 1000mg'),
    (owner_id, 'Fish Oil',            'supplement', 2,  'servings', 'breakfast + dinner', 'daily', null, null, null, null)
  on conflict (user_id, name) do nothing;

  -- Bromantane taken today (owner's first day back)
  insert into supplement_intake (user_id, compound_id, date, dose, unit)
  select owner_id, c.id, '2026-07-19', 100, 'mg'
  from compounds c
  where c.user_id = owner_id and c.name = 'Bromantane'
    and not exists (
      select 1 from supplement_intake i
      where i.compound_id = c.id and i.date = '2026-07-19'
    );
end $$;
