-- Round 2 of display names: shorter Vanguard, SoFi masks dropped.

update accounts set display_name = 'Vanguard Brokerage'
  where name like 'Vanguard: Tyler Hummel - Brokerage Account%';

-- All SoFi accounts lose the trailing ••1234 (names stay unique without them)
update accounts set display_name = regexp_replace(name, '\s*••\d+$', '')
  where name like 'SoFi:%' and name ~ '••\d+$';
