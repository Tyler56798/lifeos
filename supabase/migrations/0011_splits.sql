-- Split charges: my_share is the owner's portion of a shared transaction.
-- When set, expense math uses my_share instead of amount; the remainder goes
-- to the 'Friends owe me' receivable.
alter table transactions add column if not exists my_share numeric(12,2);
