-- Display names + hidden flag. Plaid sync overwrites `name` every run, so
-- owner-facing renames live in display_name, which sync never touches.

alter table accounts add column if not exists display_name text;
alter table accounts add column if not exists hidden boolean not null default false;

update accounts set display_name = 'American Express Gold Card'
  where name = 'American Express: American Express Gold Card ••2007';

update accounts set display_name = 'Vanguard: Tyler Hummel Brokerage'
  where name like 'Vanguard: Tyler Hummel - Brokerage Account%';

-- Old custodial UTMA account (~$0.01) — hidden from the account lists.
update accounts set hidden = true
  where name like '%UTMA Brokerage Account%';
