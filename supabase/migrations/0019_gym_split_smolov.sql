-- Owner's 6-day split seeded; per-exercise equipment, weight increment, and
-- working weight for the +/- weekly progression steppers.

alter table gym_exercises add column if not exists equipment text;
alter table gym_exercises add column if not exists increment_lb numeric(4,1) not null default 5;
alter table gym_exercises add column if not exists current_weight numeric(6,1);

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  -- Owner's split (2026-07-21): Mon–Sat, Sunday off. Tue/Fri and Wed/Sat repeat
  -- muscle groups as A/B days so each can hold its own exercises.
  insert into gym_days (user_id, name, default_weekday, position, active) values
    (owner_id, 'Chest, Biceps & Shoulders', 1, 0, true),
    (owner_id, 'Back & Triceps A',          2, 1, true),
    (owner_id, 'Legs, Abs & Shoulders A',   3, 2, true),
    (owner_id, 'Chest & Biceps',            4, 3, true),
    (owner_id, 'Back & Triceps B',          5, 4, true),
    (owner_id, 'Legs, Abs & Shoulders B',   6, 5, true)
  on conflict (user_id, name) do update
    set default_weekday = excluded.default_weekday,
        position = excluded.position,
        active = true;
end $$;
