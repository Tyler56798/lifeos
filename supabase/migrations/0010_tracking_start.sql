-- The app tracks from July 2026. Plaid's initial pull included ~90 days of
-- history — remove everything before the tracking start; prior months live in
-- the owner's historical net-worth import instead.

delete from income_events where date < '2026-07-01' and plaid_transaction_id is not null;
delete from transactions where date < '2026-07-01';
