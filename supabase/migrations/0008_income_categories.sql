-- Income streams as first-class categories. Tagging an inflow with any
-- income-behavior category auto-logs an income_event. 'Business (flipping)'
-- renamed to 'Flipping expense' to kill the ambiguity with 'Flipping income'.

do $$
declare
  owner_id uuid;
begin
  select id into owner_id from auth.users
  where email = 'tylerkhummel@gmail.com' limit 1;
  if owner_id is null then
    raise exception 'Owner user not found';
  end if;

  insert into budgets (user_id, category, monthly_limit, behavior) values
    (owner_id, 'Interest income',  null, 'income'),
    (owner_id, 'Allowance income', null, 'income'),
    (owner_id, 'Other income',     null, 'income')
  on conflict (user_id, category) do nothing;

  update budgets set category = 'Flipping expense'
  where user_id = owner_id and category = 'Business (flipping)';
  update transactions set budget_category = 'Flipping expense'
  where user_id = owner_id and budget_category = 'Business (flipping)';
  update category_rules set budget_category = 'Flipping expense'
  where user_id = owner_id and budget_category = 'Business (flipping)';
end $$;
