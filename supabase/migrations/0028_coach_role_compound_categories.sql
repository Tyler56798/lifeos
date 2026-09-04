-- Coach access (2026-09-04): a second login that can read AND write the
-- owner's HEALTH data (vitals, labs, DEXA, Oura, food, water, compounds, gym)
-- and nothing else. Implemented at the database: the coach signs in with his
-- own Supabase account; policies on the health tables let a session whose
-- email is registered as 'coach' in app_roles act on rows owned by the owner.
-- Finance tables keep owner-only policies, so the coach's session simply sees
-- no rows there even if he reached a finance page (the middleware also fences
-- him to /health, /food, /gym, /smolov).

create table if not exists app_roles (
  email text primary key,
  role text not null check (role in ('owner', 'coach')),
  created_at timestamptz not null default now()
);
alter table app_roles enable row level security;
drop policy if exists self_read on app_roles;
-- A signed-in user may read their own row (the middleware asks "am I the coach?").
create policy self_read on app_roles for select
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
revoke all on app_roles from anon;
grant select on app_roles to authenticated;

insert into app_roles (email, role)
select lower(email), 'owner' from auth.users where lower(email) = 'tylerkhummel@gmail.com'
on conflict (email) do nothing;

create or replace function is_coach() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from app_roles
    where role = 'coach' and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function owner_uid() returns uuid
language sql stable security definer set search_path = public as $$
  select u.id from auth.users u
  join app_roles r on lower(r.email) = lower(u.email)
  where r.role = 'owner'
  limit 1;
$$;

grant execute on function is_coach() to authenticated, service_role;
grant execute on function owner_uid() to authenticated, service_role;

-- Health tables the coach may read and write on the owner's behalf.
-- Deliberately NOT: oura_tokens, chat_messages (his own rows via owner_all),
-- tasks, push_subscriptions, and every finance table.
do $$
declare
  t text;
begin
  foreach t in array array[
    'health_metrics', 'macros', 'workouts', 'oura_daily', 'blood_panels', 'dexa_scans',
    'food_logs', 'compounds', 'supplement_intake', 'water_intake', 'daily_log',
    'gym_days', 'gym_exercises', 'gym_sets', 'gym_sessions', 'user_settings'
  ]
  loop
    execute format('drop policy if exists coach_all on %I', t);
    execute format(
      'create policy coach_all on %I for all using (is_coach() and user_id = owner_uid()) with check (is_coach() and user_id = owner_uid())',
      t
    );
  end loop;
end $$;

-- Compounds: coach-managed protocol. Category replaces the coarse kind for
-- display; kind stays in sync (supplement vs compound) for existing code.
--   anabolic   — Anabolic compounds
--   supporting — Supporting compounds (ancillaries, PCT, organ support)
--   supplement — Supplements
--   focus      — Focus & cognition (modafinil, bromantane — owner's bucket)
alter table compounds add column if not exists category text;
alter table compounds add column if not exists instructions text;
update compounds set category = case when kind = 'supplement' then 'supplement' else 'supporting' end
where category is null;
alter table compounds alter column category set default 'supplement';
alter table compounds alter column category set not null;
alter table compounds drop constraint if exists compounds_category_check;
alter table compounds add constraint compounds_category_check
  check (category in ('anabolic', 'supporting', 'supplement', 'focus'));
