-- Fix: PostgREST upsert cannot target a partial unique index — replace with a
-- real unique constraint (multiple NULLs are allowed on unique constraints).
drop index if exists accounts_plaid_account_idx;
alter table accounts drop constraint if exists accounts_plaid_account_id_key;
alter table accounts add constraint accounts_plaid_account_id_key unique (plaid_account_id);

-- Transaction review flow
alter table transactions add column if not exists reviewed boolean not null default false;

-- Fixed budgets: measured as a flat monthly amount, never from transactions
-- (rent: owner fronts the whole check and is repaid by roommates).
alter table budgets add column if not exists is_fixed boolean not null default false;
update budgets set is_fixed = true where category = 'Rent';

-- Auto-detected income (Zelle allowance) dedupes on the source transaction
alter table income_events add column if not exists plaid_transaction_id text;
alter table income_events drop constraint if exists income_events_plaid_tx_key;
alter table income_events add constraint income_events_plaid_tx_key unique (plaid_transaction_id);
