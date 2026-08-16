-- Named split allocations: who owes what on a split charge.
-- Array of { "name": "Cole", "amount": 27.19, "settled": false } objects.
-- my_share stays the owner's portion (amount − sum of allocations); the
-- allocation entries itemize the friends' side per person so repayments can
-- be matched and cleared per person instead of whole-tab.
alter table transactions add column if not exists split_allocations jsonb;
