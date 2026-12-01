# NOTES.md — decisions, provided values, and assumptions

Running log per CLAUDE.md. Updated 2026-09-04 (IOU redesign, push self-heal, net-worth dating).

## Five owner issues (2026-09-04) — all fixed + deployed same day

1. **Push toggle turned itself off every 1–2 days.** Root cause: the toggle only
   reflected `pushManager.getSubscription()` in that browser; iOS rotates/drops
   the subscription and nothing re-subscribed. Fix: `src/lib/push-client.ts`
   reconciles silently on every app open + foreground (permission granted → re-
   subscribe and re-POST; explicit "turn off" sets a localStorage opt-out the
   reconcile respects), `public/sw.js` handles `pushsubscriptionchange` and
   always shows *some* notification (silent pushes get the site's push revoked),
   `lib/push.ts` logs every non-410 failure (they were swallowed),
   `push_subscriptions.last_seen_at` updates on each re-POST. Test push 2026-09-04
   to all 3 stored Apple endpoints: 201 each.
2. **Open tasks showed 10 of 16.** Dashboard query had `.limit(10)` ordered by
   created_at DESC and the header count was the truncated length; chat saw 20.
   Now `lib/tasks.ts` sorts every open task priority → deadline → age; chat 100.
3. **Income / expense / NW-change tiles expand** (`components/finance-tiles.tsx`):
   income events; expenses by category → transactions, paybacks, uncategorized
   (not counted); NW change per account vs the previous month-end.
4. **IOU redesign** (owner model "A"): a fronted charge counts IN FULL as an
   expense the month it happens (splits only record who owes what); an inflow
   filed as `Friends payback` / `Parents payback` (behavior `iou_payback`)
   REDUCES that month's expenses. New charge category `Parents owe me`
   (`Parents payback` was doing both jobs; positive rows migrated). Receivable
   balances are DERIVED from unsettled transactions (`lib/iou.ts`,
   `transactions.iou_settled_at`) — no stored ledger, no `metadata.applied`, no
   Zelle/Venmo amount matching (`autoClearReceivables` + `RECEIVABLES` deleted;
   the roommate PAYABLE keeps its banner). Clearing = `POST /api/iou/settle`
   (`{id}`, `{id, person}`, `{party}`, `{id, undo:true}`) from the IOU cards.
   Data: the 16 pre-existing items were settled (parents backdated to
   2026-08-21 — Lisa Hummel Zelle $1,335; friends today), plus two legacy
   leftovers (BevMo 8/6, Xfinity 7/19) already paid per the 8/16 audit. Both
   receivables now $0; anything the owner files from here on stays open until
   clicked. Budget bars now show the full charge (owner accepted this cost).
5. **Net worth dating + change.** Snapshots gain `as_of` (ET day of
   `captured_at − 3h`; migration 0025 backfilled, deduped, unique per user-day).
   The 00:10 ET nightly capture is therefore dated the day it closes — the
   "Aug 1 = 64,346" row is really Jul 31. "NW change" = live net worth −
   snapshot for the last day of the previous month.
   **Rent earmark rule (owner, round 3):** `Earmarked: Rent check` is a
   TEMPORARY liability — it appears when the rent money lands in SoFi at the
   start of the month and disappears when the check is cashed (~10th). It is
   therefore ZERO at every month-end and the snapshot cron must NOT re-arm it
   (an earlier version of this day's work did, and applied −$3,100 to the Jul
   31 / Aug 31 closes — both reverted). The first Plaid sync of the new ET
   month re-arms it (`rearmRecurringEarmarks`); `autoClearEarmarks` zeroes it
   when the ≈$3,100 "check" withdrawal posts. So "NW change since Aug 31" in
   early September legitimately reads ≈ −$2k: the +$2,166 allowance came in,
   the −$3,100 earmark is armed, and it nets back out when the check clears.
   Trend chart is a real time axis (`XAxis type="number" scale="time"`) with
   3M / 1Y / All (default 1Y); the old categorical axis gave 47 monthly and 47
   daily points equal spacing → the flat shelf Jul 26–Aug 26.
   History corrections applied (owner-approved): Aug 1–15 closes −$3,100
   (rent money was in checking, check not cashed until 8/19, earmark had not
   been re-armed); Aug 21 onward −$770.94 / −$942.86 (parents' receivable
   should have been zero after they paid); Aug 31 onward −$200 (sold
   "Flipping: side table/TV stand", zeroed as of last month, proceeds were
   already logged as income). Month-ends now: Jun 30 $63,905 · Jul 31 $64,346
   · Aug 31 $66,977. An account_snapshots row (Parents owe me = 0, side table
   = 0) sits at the Aug 31 capture so the per-account panel reconciles.
   Chat `set_earmark` no longer wipes `auto_clear.recur` / `cleared_history`
   (the 2026-09-02 reset had silently disabled the monthly re-arm; restored).
   Review route now deletes a stale `income_events` row when an inflow is
   re-filed as non-income (allowance auto-detect rows are kept).

### Follow-ups the same day (owner review round 2)

- **Expenses include unreviewed charges** until categorized (owner: "I don't
  categorize every day; I don't want to see $1,280 when there's $800 sitting
  uncategorized"). Reviewing moves a charge to its category or out (transfer).
- **NW trend = month-end closes only + today's live value (hollow dot)**, ranges
  1Y / All. The nightly snapshot still runs (it captures month-ends and feeds the
  per-account NW-change panel); it just isn't plotted.
- **Aug 1 2026 jump explained:** SoFi Checking +$4,352.69 that day = three
  Zelles landing: dad $2,166 (allowance income) + Hawken $1,033 + Hawken $1,153
  (roommate rent). Nothing else moved. Under the month-end earmark rule the
  roommate money is offset by the $3,100 "Earmarked: Rent check" liability.
- **July 2026:** Jun 30 (imported, $63,905) → Jul 31 ($64,346) = +$441 after
  the round-3 revert. Jun 30 → Jul 19 (first app snapshot) +$730; Jul 19 →
  Jul 31 per account: Amex −$159, roommate payable −$250, Chase 6361 −$63,
  Chase 8606 +$127, JetBlue −$6, friends receivable +$25; the rent check
  cashed 7/24 (checking −$3,063) cancels the earmark clearing (+$3,100).
- **Vanguard:** sync error is `NO_ACCOUNTS: no valid accounts were found for this
  item` (since 2026-07-29), not a login problem. Added per-institution
  **Reconnect** (Plaid update mode with `account_selection_enabled`) and
  **Remove** (Plaid `itemRemove` + delete plaid_items; accounts cascade,
  transactions keep their rows) on the Connected Banks list
  (`components/plaid-item-actions.tsx`, `/api/plaid/relink`, `/api/plaid/item`).
  `plaid_items.last_error` (migration 0026) stores the real Plaid error code per
  institution and shows inline. If Reconnect can't re-select the brokerage,
  Remove then "+ Connect bank" — the Vanguard brokerage row ($58k) leaves net
  worth between those two steps.
- **Chat can delete logs**: `delete_log` tool (food / supplement / water /
  health_metric / workout / income) by date + match word or id; disambiguates
  when several match; food deletions recompute the day's macros.

### Round 4 (same day)

- **Roommate rent money is never the owner's net worth, even at month-end.**
  Aug 31 close: −$2,066 (Hawken + Jacob Zelles dated Aug 31) → earmark baseline
  2,066 at that capture. Going forward `auto_clear.rearm_on =
  {pattern:"hawken|jacob davidson", min_amount:900}` makes
  `rearmRecurringEarmarks` grow the earmark by each roommate inflow since the
  last clear (cap $3,100); the new-month rollover still sets the full amount.
- **Refunds are a receivable.** "Plan to refund" (refund_status=pending) and the
  "Refund" category were two disconnected paths; now one list (`lib/refunds.ts`):
  pending charges are excluded from expenses and summed into the derived asset
  **"Refunds pending"** (recomputed on review / refund actions / every sync).
  `/finance` has a Refunds card (Got it ✓ = received, Not coming = cancelled →
  counts as an expense again; cancelled "Refund"-filed charges drop to
  uncategorized). Filing a charge as Refund now also flags it pending + opens
  the "Get refund: …" task. Existing Refund-filed charges were flagged and tasks
  opened (Mp 400 $10, Beacons.ai $200, two annual fees $150/$250, Uber $17.84);
  Anthropic $100 and Bodyspec $49.95 were already pending (their tasks had been
  closed 8/28). Aug 31 baseline for the asset: $359.95. Month-ends now: Jul 31
  $64,346 · Aug 31 $65,270.
- **"Lila"** added as an expense category (no limit).
- Vanguard reconnected by the owner 2026-09-04 12:15 (sync clean). Plaid
  delivers no transactions for the investment account, so the money-market
  dividend shows only as balance growth — not in the review queue and not
  logged as income. Offered: pull dividends via Plaid investments and log
  them as Interest income.

### Round 5 (same day) — refunds, final model

- **A pending refund STAYS an expense** in its category **and** is an asset of
  equal value in "Refunds pending" (owner: balance sheet vs P&L; no double
  count). When the credit posts the card balance drops and the asset drops;
  `matchRefunds` sets charge + credit to "Refund", which is now **expense**
  behavior, so they net to zero. Credits (negative amounts) in any spending
  category reduce that category (store returns too).
- **Auto-detect:** exact amount, dated on/after the charge, preferring the same
  card (`account_id`) then the same merchant; runs on every sync and on flag.
- **"Not coming" bug:** `refund_status` had a check constraint allowing only
  pending/refunded, so `cancelled` was rejected and the button hung. Migration
  0027 allows it; the card now shows the API error if anything fails.
- Owner decisions: Mp 400 $10 received; Bodyspec $49.95 and Anthropic $100
  cancelled (kept as expenses). Pending now: Beacons.ai $200, annual fees
  $150 + $250 (downgraded cards), Uber $17.84 → asset $617.84; Aug 31 baseline
  $200 → Aug 31 close $65,110.54.
- **Vanguard increases = Interest income** (`accounts.metadata.income_on_increase`
  on the brokerage row; `syncItemBalances` logs each positive delta as an
  income_event, deduped by account+day+balance). Backfilled the +$355.53
  (Jul 29 → Sep 4) as 2026-08-31 interest. Deposits into Vanguard would be
  mis-logged — owner said "unless I say otherwise".
- Stale badges removed (is_stale_after_days = null): Popup Bagels, Last
  month's rent, Boat, Truck — owner confirmed the values.

## Coach access + protocol management (2026-09-04, round 6)

- **Roles** (`app_roles`, keyed by email): owner + coach. `is_coach()` /
  `owner_uid()` (security definer) back `coach_all` RLS policies on the HEALTH
  tables only (health_metrics, macros, workouts, oura_daily, blood_panels,
  dexa_scans, food_logs, compounds, supplement_intake, water_intake, daily_log,
  gym_*, user_settings). Finance tables, tasks, chat_messages (his own rows
  only), oura_tokens, push_subscriptions stay owner-only. Verified with a
  simulated authenticated JWT: coach sees health rows, 0 rows everywhere else,
  insert on transactions → 42501.
- **App layer:** `getViewer()` → role + subjectId (owner's uid for the coach);
  `getHealthActor()` returns `{id: subjectId, ...}` so health routes keep using
  `user.id` and write to the owner. Middleware (`proxy.ts`) fences a coach to
  /health, /food, /gym, /smolov (anything else → /health). AppShell hides
  Home/Finance for role=coach (COACH badge). Health page hides Oura connect
  for the coach. Chat: coach allowed, `COACH_TOOLS` only, no finance context,
  own chat history, tools write to the owner.
- **Registering the coach:** create the user in Supabase Auth (email +
  password, auto-confirm), then owner tells chat "set coach email to …"
  (`set_coach_email`, owner-only; empty email revokes). Nothing else needed.
- **Protocol:** compounds.category ∈ anabolic | supporting | supplement |
  focus (+ instructions). Migration defaulted supplements→supplement, rest→
  supporting; Modafinil + Bromantane moved to focus. `CompoundManager` on
  /food (add / edit / retire = active=false), `/api/compounds`, chat
  `manage_compound`. Page renamed "Food, Supplements & Compounds".
- **Water averages:** per-day average over the last 7 / 30 completed days and
  the last 4 weeks, under the water bar.
- **Exports:** `/api/export/health?scope=all|vitals|labs|nutrition|training`
  → plain-text CSV sections (blood panels flattened one row per marker),
  buttons on Health Data (owner + coach; hidden for demo).

## Finance audit + named splits (2026-08-16)

Owner-requested cleanup applied directly to prod DB (no deploy needed):

- **I owe roommate** $250 → $0 (settled offline); **Friends owe me** minus the
  Xfinity $25.47 (same settle-up) and BevMo $167.76 (sister repaid) → $132.08.
- Sister's 8/7 Venmo −$167 recategorized Flipping income → Friends payback;
  the 8/9 −$250 Venmo was un-reviewed back into the queue (unknown purpose —
  owner should confirm whether it's really flipping income).
- **Root cause the owner hit ("never asked me to review those Venmos")**: a
  learned rule `venmo → Flipping income` (created 7/20) auto-marked every
  incoming Venmo reviewed. Deleted, along with 8 more dangerous rules
  (walmart/bevmo! → Friends owe me, chevron/bi-rite/new seasons/honeydew →
  Parents payback, rei → Food, xfinity → Living expenses): an IOU-category
  rule hit at sync time marks the tx reviewed WITHOUT the tab side effects.
  The review route now refuses to learn rules for IOU categories, and sync
  now logs income_events for rule-classified income inflows (the BofA
  allowance rule was silently skipping them).
- **Rent earmark** re-armed at $3,100 for August (it had cleared 7/24 for
  July's check and stayed at $0 — that's why the "extra $3,100" showed with
  no offsetting liability). `auto_clear.recur = "monthly"`: sync re-arms it
  each new ET month after its last clear; clears append to
  `metadata.cleared_history` and never re-match a previously-used tx. The
  Accounts list badges earmarks "waiting to be pulled" / "pulled Jul 23".
- **Named splits** (migration 0024, `transactions.split_allocations`): splits
  can allocate exact portions to named people ("by name…" in the reviewer,
  quick-review card and row). My share = amount − allocations and lands in
  the chosen expense category (even splits previously categorized as
  "Friends owe me" made the owner's own share invisible to budgets — legacy
  rows left as-is). IOU cards show per-person chips and per-item names;
  repayment matching also matches one person's outstanding total (±$15) and
  approving subtracts just their portion, marking their allocation entries
  settled.
- Legacy even splits (`ways`) still work; income splits stay ways-only.
- Gym membership: YMCA $53/mo sits under Living expenses because the owner
  categorized it that way on 7/19 (rule `ymca → Living expenses`). Left
  alone per owner ("never mind").

## STATUS — pick up here (2026-07-20)

**Phase 5 is complete.** Added on top of the 07-19 state:

- **Water tracking**: `water_intake` + `user_settings` (keys `water_bottle_oz`,
  `water_goal_oz` — both UNSET until owner tells chat; UI prompts). Chat tools
  `set_water_bottle`, `set_water_goal`, `log_water` ("finished a bottle" = 1
  bottle). Health page hydration card w/ progress bar + pace marker (+Bottle /
  Undo buttons, `/api/water/log`). Pace model: even drinking 8am–10pm ET.
- **Nag engine**: `/api/cron/nag-engine` every 30 min (vercel.json). Quiet hours
  22:00–08:00 ET. Max 3 pushes/run, ranked: broken commitments > supplements/
  overdue > water > approaching tasks > weigh-in > heads-up. Cadence memory in
  `nag_state` (level = escalation tone). Supplement dose confirmation: morning
  group nags from 9am every 2h until confirmed via Take buttons or voice; night
  group (timing ~ 'night') from 8pm every 90min. Water nags 10am–9:30pm when
  behind pace by > max(1 bottle, 10% of goal). Weigh-in nag 9–11am.
- **Commitments**: `task_commitments`; chat tools `set_task_commitment` /
  `reschedule_task` (both sync task.deadline, set task status 'committed',
  reset nag escalation). kept = completed before committed time; missed =
  time passed while active (cron marks it) or completed/rescheduled late;
  rescheduled-before-due = neutral. Kept-rate chip on Home tasks card.
  Task nag cadence by priority: broken promise 1h/2h/6h (high/med/low);
  overdue deadline 2h/6h/24h; <24h out 3h/8h/24h; <72h daily; no-deadline
  high-priority daily.
- **Web Push**: `push_subscriptions` table, `/api/push/subscribe` (GET returns
  VAPID public key), enable/disable toggle in the bell dropdown, sw.js push +
  notificationclick handlers (tag-replace + renotify). `@types/web-push` dev dep.
- Chat system prompt now carries stack + today's confirmation status + water
  state; bell dropdown also shows unconfirmed doses and water-behind in-app.
- **Income splits / roommate payable** (owner request, 2026-07-20): splitting
  an income inflow in the reviewer (e.g. $500 couch sale, 2 ways) counts only
  my share as income and adds the rest to the 'I owe roommate' liability
  (`applied` dedup, mirrors receivables). Outgoing Zelle/Venmo ≈ owed (±$15)
  → approve-to-settle notice on Finance; approving categorizes it 'Roommate
  payback' (excluded) and zeroes the payable. Un-splitting reverses it.
  Finance section renamed 'Owed to Me' → 'IOUs' (receivables + payables);
  itemized rows now show the owed portion (|amount| − |my_share|).

**Owner to-dos to activate**: (1) tap "Enable push nags" in the bell menu on
phone + desktop — iPhone requires Add to Home Screen first; (2) tell chat the
bottle size and daily water goal; (3) production deploy pending owner approval.

**Then Phase 6**: daily_log (alcohol y/n), correlation charts (kept-rate is
now available as an input), phone-sizing pass, notification tuning.

## Pre-Phase-5 status (2026-07-19)

**Live in production**: https://lifeos-five-sigma.vercel.app (Vercel project `lifeos`).
All crons active: plaid-sync 3:50 UTC, snapshot 4:10 UTC, oura-sync 12:00 UTC,
loan-payment 6th 14:00 UTC, weekly-nutrition Mon 00:00 UTC.

**Done**: Phases 0–4 fully. App-wide Humanaut redesign (light theme, Poppins,
sidebar shell Home/Health/Finance, SVG icon system, 17px scale). Finance:
Plaid×5, self-learning categorization (tracking since 2026-07-01), fixed rent,
splits, receivables (parents Zelle name-matched to Lisa/Brad Hummel ±$50,
friends ±$15), refunds, earmarks (rent check $3,100 pending auto-clear),
flipping sold-flow, 47 months history imported (truck gift backed out Aug'25),
exponential $100k projection. Health: voice logging (weight/BP/food w/ micros/
workouts/supplements), Oura OAuth + full-history sync, blood panels (16k-token
extraction, ~30 canonical marker aliases across Quest/Labcorp, notes, delete,
per-marker trends), DEXA (notes, body-fat + lean/fat charts), weekly nutrition
report, collapsible categories. Phase 5 core: compounds/supplement_intake seeded
with owner stack, take-today list w/ cycle+weekday logic, tolerance-break
warnings, log_supplement_intake chat tool. Demo privacy toggle (blurs finance
numbers, top bar eye button).

**Owner's stack (seeded 2026-07-19)**: Ibutamoren (MK-677) 25mg AM/PM daily,
8w on/2w off, cycle started 2026-07-15 · Bromantane 100mg weekdays (restarted
Sun 07-19) · Modafinil 100mg weekdays (Rx) · Accutane 30mg daily · oral
Minoxidil 2.5mg daily · Mag L-Threonate 3 caps night · Glycine 3g night ·
Fish Oil breakfast+dinner. More supplements to be added later.

**Open items**: owner may pick different Finance icon / logo mark (ideas
offered; interim: chart-line + pulse-badge). Owner has duplicate Aug-19-2025
blood panel (can delete via UI).
Oura full-history backfill button available if history looks short. Rest of
supplement stack to seed when owner provides.

## Confirmed decisions (from owner)

- App name: **LifeOS** (keeping the placeholder).
- Auth: single account, email + password, locked to `tylerkhummel@gmail.com`. Password set by owner in Supabase dashboard.
- Vercel: linking/CLI approved. **No production deploy without asking.**
- Home timezone: **America/New_York** (Boston). Crons pinned to it; UI renders in the device's local timezone automatically, so travel needs no configuration.

## Student loan (College Avenue) — for §5.2 amortization

- Current balance: **$29,077.41** (as of 2026-07-19)
- Fixed APR: **3.79%**
- Monthly autopay: **$357.45**
- Next payment due: **2026-08-05** → monthly cron should run on/after the **5th**
- Original loan amount: $29,280; remaining term 94 months; principal-and-interest repayment

## Manual accounts — Phase 1 seed values

| Account | Value | Notes |
|---|---|---|
| Boat | $350 | → $0 when sold |
| Cash on hand | $0 | |
| Popup Bagels (franchise) | $10,725 | **Basis, not market value** — one account (owner confirmed "franchise group" and Popup Bagels are the same thing) |
| Flipping: PC | $800 | |
| Flipping: side table / TV stand | $200 | |
| Flipping: Pottery Barn dresser | $200 | |
| Flipping: bar cart | $30 | |
| Flipping: glass bathroom shelving | $30 | |
| Last month's rent (deposit) | $1,034 | |

- Owner updates manual accounts ~end of each month.

## Budget (categories seeded now, enforced in Phase 2)

- Rent: **$1,034/mo** → drops to **$625/mo** once a fourth roommate joins
- Food: **$650/mo** → bump to **$850/mo** when rent drops
- Subscriptions: **$30/mo** (Crunchyroll $10 + Claude Code $20)
- Gas: **excluded** — business expense attributed to flipping, not budgeted

## Income

- Parental allowance: **$2,166/mo**, paid on the **1st**, agreed for **12 months** starting ~May 2026 (2 payments received as of July 2026) → `income_events`

## Goals

- Net worth: **$100,000 by May 2027**
- Income: **$10,000/month by May 2027**

## Assumptions I made (flag if wrong)

1. Manual-account staleness threshold: **30 days** for all manual accounts (owner said they update monthly).
2. Allowance start inferred as ~May 2026 from "gotten two months so far" — confirm exact first-payment date before seeding `income_events`.
3. Dashboard is always-dark themed (personal preference assumed; easy to change).
4. Placeholder app icons (dark square with "L") — replace with a real icon whenever.
5. Env var names follow PROJECT_SPEC §9. Supabase's newer "publishable"/"secret" API keys work fine in the anon/service-role slots.
6. Next.js 16 renamed `middleware.ts` → `proxy.ts`; the single-user auth gate lives in `src/proxy.ts`.
7. Water tracked in **fluid ounces**; pace assumes even drinking **8am–10pm ET**; a "behind" nag needs a deficit > max(1 bottle, 10% of goal).
8. Quiet hours **10pm–8am ET** (hardcoded default in the nag cron; `user_settings` can carry an override later).
9. Committing a task also overwrites its `deadline` so every surface shows the promised time.
10. Food tab targets (2026-07-21, owner asked for "true optimal, not FDA"): curated optimal-intake table in `src/lib/nutrition-targets.ts` (e.g. vit D 50mcg/2000IU, C 400mg, potassium 4700mg, choline 700mg; sodium/iron/selenium treated as limits). Macros: protein = 1g/lb of latest logged weight, calories 2800 / carbs 300g / fat 90g as maintenance estimates for ~178lb — owner should correct if cutting/bulking. Week = Monday-start ET. Micro set expanded (+E, K, B6, selenium, choline) in the log_food tool.
11. "Vault" (owner, 2026-07-21) was dictation garble for water tracking — no Vault feature exists or is planned.

## Phase 1 implementation notes (2026-07-19)

- Chat router: `POST /api/chat`, manual Claude tool loop (max 5 rounds), model from
  `CLAUDE_MODEL` env (default `claude-fable-5`). Handles `refusal` stop reason.
  Tools live: `update_manual_account`, `create_task`, `add_feature_request`.
- Crons (`vercel.json`, UTC): daily snapshot 04:10 UTC (~00:10 ET); loan payment
  on the **6th** at 14:00 UTC (autopay posts the 5th). Both require
  `Authorization: Bearer $CRON_SECRET`. Loan cron is idempotent via
  `metadata.last_applied` (YYYY-MM).
- Migrations: `supabase/migrations/*.sql` applied by `npm run db:migrate`
  (needs `SUPABASE_DB_URL`); tracked in a `_migrations` table. The 0001 seed
  requires the owner auth user to exist and is `on conflict do nothing`.
- Budgets/goals are seeded now but not yet displayed (budgets surface in
  Phase 2, goals chart in Phase 3).

## Monthly money model (owner-confirmed 2026-07-19, Phase 2+)

- **Income** (vs $10k/mo goal): `income_events` only — parental allowance, flipping
  proceeds, business income. Spending never reduces it.
- **Expenses**: budget-categorized transaction spend (Plaid). Gas excluded
  (flipping business expense).
- **Investment gains/losses**: neither income nor expense. They appear only in
  **monthly net-worth change**; `NW change − (income − expenses)` ≈ market/valuation
  movement.
- Dashboard shows all three monthly: income MTD, expenses MTD, NW change MTD.

## Category taxonomy (owner-driven, 2026-07-19)

- **expense** (count toward spending): Food ($650 limit), Subscriptions ($30),
  Living expenses, Personal, Car — last three limitless, shown as totals.
- **fixed**: Rent $1,034/mo flat (owner fronts $3,100, roommates repay — tx ignored).
- **excluded**: Transfer (cc payments, savings↔checking, →Vanguard), Rent received,
  Friends payback, Business (flipping), Refund.
- **income**: Flipping income — categorizing an inflow here auto-logs income.
- Review page learns merchant→category rules; transfers auto-detected.
- Refund flow: "Plan to refund" → high-pri task; equal-amount same-merchant credit
  auto-pairs and completes the task. Partial refunds (MP400 $10 overcharge) need a
  manual "Refund" categorization on the credit.
- Truck: manual account for now, staleness 35 days; owner updates by voice.
  KBB scraper decision deferred to Phase 4 (worth revisiting: formula-based
  depreciation may beat scraping).

## Tracking boundaries (owner-set, 2026-07-19)

- **Transactions tracked from 2026-07-01** (`TRACKING_START` in src/lib/plaid.ts).
  Plaid's initial history backfill was purged; sync drops anything earlier.
- Pre-app months come from the owner's historical net-worth import (monthly,
  since ~Nov 2022). For those months, **net-worth change = net income proxy**
  on the income chart; real income_events take over from July 2026.

## Incident log

- 2026-07-19: create-next-app's generated `CLAUDE.md` briefly overwrote the project `CLAUDE.md` during scaffolding; restored from the original content, with an added `@AGENTS.md` import (Next.js 16 guidance bundled by create-next-app).

## Page layout decisions (2026-07-21)

- **Food & Supplements is one page** (`/food`): supplement stack, water tracker,
  and the always-live daily + weekly macro/micro bars. The old Supplements nav
  anchor into /health is gone; Health Data is measurements only (vitals, Oura,
  blood markers, DEXA, workouts).
- **Nutrition reports removed** per owner: no generate button, no Sunday cron
  (`weekly-nutrition`), no weekly_reports UI. The bars ARE the nutrition view.
  The `weekly_reports` table is left in the DB (harmless, holds old rows).
- **Un-review** (`/api/transactions/unreview`) only flips `reviewed=false`;
  category, splits, and ledger effects stay until the re-review changes them —
  so un-review + re-confirm is a no-op on balances.

## Gym page (2026-07-21)

- Third Health page: `/gym` — 6-day split, Sunday rest, mix-and-match friendly.
- Tables: gym_days (default_weekday 0-6), gym_exercises (unique per day+name so
  re-imports keep history), gym_sets (one row per checked-off set, weight 0 =
  bodyweight, unique per exercise+date+set_number), gym_sessions (which split
  day a date was; explicit pick overrides the weekday default).
- Routine source of truth = owner's pasted notes → `/api/gym/import` (Claude
  parses to structured days/exercises; replace-mode deactivates old days but
  set history survives).
- Progressive overload = double progression: all sets at rep_high → suggest
  +5 lb (+10 if ≥100 lb); otherwise "beat last time" with last session shown.
- Chat: log_lift ("bench 185 for 8") appends the next set today and pins the
  day's session. log_workout stays for cardio / off-routine.

## Gym v2 + Phase 6 (2026-07-21)

- Day view groups exercises by muscle (chest/back/legs/shoulders/biceps/triceps/abs).
- "Mark whole day done" logs every remaining set at working weight × target reps
  (already-checked sets untouched). Smolov sessions have the same one-tap button.
- Smolov overwrites the CURRENT week (week 1 = this past Monday) and locks the
  page: no day picker, split hidden, accessories rendered from the owner's own
  exercises per weekday (Tue back/bi/abs, Thu legs/abs, light adds on bench days).
- Phase 6 shipped: daily_log table, log_daily chat tool (alcohol/nights + notes),
  Correlations & Daily Log section on Health Data — readiness/sleep overlay with
  morning-after markers + after-drink vs sober averages. Kept-commitment rate
  was already live (Phase 5). Notification tuning constrained by Hobby's daily
  cron limit (nag engine runs 6pm ET daily until Pro/external trigger).
- ALL PROJECT_SPEC PHASES (0-6) COMPLETE.

## Smolov v2 + morning brief (2026-07-21)

- /smolov is its own page + "⚡ Smolov" nav tab (appears only while the mode is
  on). Gym shows a compact banner linking to it.
- Weekly jumps are EARNED from logged reps vs prescribed (133/week):
  100% → +10, 90% → +5, 75% → +2.5, below → repeat. Computed live from
  gym_sets, no extra tables.
- Readiness < 70 → amber warning banner on Gym + Smolov pages.
- Morning brief cron (8:15am ET push, after oura-sync): readiness/sleep,
  today's session (Smolov prescription or split day), yesterday's cal/protein
  vs target (+400 in Smolov), doses due, water goal, unreviewed txns,
  commitments due today.
- PENDING Vercel Pro payment (owner doing it): flip nag-engine back to
  */30 * * * * in vercel.json and redeploy.

## Pro-plan cadence + macro goals (2026-07-21)

- Vercel Pro active: nag-engine back to */30, plaid-sync every 6h, weekly-digest
  Sunday 6pm ET (gym sessions, food adherence vs target, water days hit,
  promises kept, drink nights, month income).
- Gym nag: scheduled day with zero sets by 5pm ET → push at 5/7:30/9:30pm;
  Smolov bench days rank higher and link to /smolov. Smolov off-days never nag.
- macro_targets user_setting overrides the Food-bar targets; chat tool
  set_macro_targets does partial updates ('bump protein to 180'), reset=true
  restores defaults. Smolov +400 kcal stacks on top of overrides.

## Mobile pass + nightly brief (2026-07-21)

- Privacy mode: -webkit-text-security dots (blur fallback), toggle moved off
  the top bar to sit beside the Finance header; income "% of $10k" masked;
  budgets and IOU sections intentionally unmasked.
- Home page: inline chat removed — chat lives only behind the bubble icon.
- Mobile: pinch-zoom locked (viewport maximumScale 1), overscroll bounce
  killed, scrollbar hidden < 640px. Header = logo + Health/Finance toggles
  with a subcategory pill row; desktop sidebar unchanged.
- accounts.display_name (Plaid sync never overwrites) + accounts.hidden;
  Amex dedupe, Vanguard numbers stripped, UTMA custodial hidden.
- Nightly brief cron 9:30pm ET: day close (food vs target, unconfirmed doses,
  water, missed Smolov session) + tomorrow's session.
- Oura gap root cause: cron dead during the blocked-deploy window; manual
  sync recovered Jul 21. Jul 18-20 don't exist in Oura's cloud (ring never
  synced) — will backfill when the ring uploads. Hero "as of" now shows the
  data's date, not today's. HRV/RHR rows note higher/lower-is-better.

## Mobile pass 2 — masking v3 (2026-07-21)

- Privacy masking is now asterisks (✱✱✱) at the element's own font size/color,
  numbers ONLY — .priv must always wrap a bare number, never words. Charts use
  .priv-chart: value axis, tooltips, and goal labels hidden; date axis stays.
- Masked: net worth + assets/liab numbers, projection date, income/expense/NW
  change numbers, $10k goal mentions, chart value axes, account balances,
  IOUs, budget numbers. NOT masked: percentages (27% of goal), dates/months,
  all words, and the entire transactions page.
- overflow-x: clip on html/body — nothing can create sideways scroll.
- MetricRow/ColumnHeads: range bar, sparkline, and normal-range column are
  desktop-only; mobile rows are name + value + chevron (details on expand).

## Masking v4 — blur, finalized (2026-07-21)

- .priv = blur(0.22em) — scales with font size so the 5xl net-worth number is
  as unreadable as small print; commas/decimals keep their shape.
- Charts: recharts puts y-axis tick labels in a SEPARATE z-index layer classed
  "recharts-yAxis-tick-labels" (NOT inside .recharts-yAxis) — the CSS uses
  [class*="recharts-yAxis"] substring match. Dates/months never masked.
- Debugging trap: a frozen Chrome renderer serves stale screenshots while JS
  still executes — computed styles said blur applied, paint said otherwise.
  Reload the tab before trusting pixels.
- Vanguard → "Vanguard Brokerage"; all SoFi accounts lose trailing ••1234.

## Privacy mode: charts show dummy data (2026-07-21)

- Hide $ no longer blurs charts. usePrivacy() (localStorage + "lifeos-privacy"
  event) makes NetWorthChart and MonthlyBars render randomly generated series
  while ON: trend = noisy upward curve (random start/end each load), income
  bars 300-11.5k, NW change bars -2.5k..7.5k. Real dates/months kept, axes and
  tooltips visible — the app demos naturally while revealing nothing.
- Text numbers (.priv) still blur at 0.22em.

## Privacy mode v5 — dummy numbers everywhere, blur removed (2026-07-21)

- PrivacyMasker (mounted in AppShell) rewrites every .priv element's digits
  with random ones — format-preserving: commas kept, cents keep 2 digits,
  years stay 20XX, day-of-month stays 1-28. Originals in data-priv-real,
  restored on toggle-off; MutationObserver re-masks after router.refresh.
- Pre-paint inline script in layout sets data-privacy from localStorage so
  real numbers never flash; CSS hides unmasked .priv until the masker runs
  (suppressHydrationWarning on <html> for the pre-paint attribute).
- Charts already render randomized series. Blur is fully gone.

## Demo/net-worth incident + privacy mode removed (2026-07-24)

- **Incident:** daily-snapshot cron summed ALL users' accounts into one
  net_worth_snapshots row written to the owner (single-user assumption from
  Phase 1). First run after the class-demo seed (Jul 23) inflated owner NW by
  the demo's ~$14k (assets +$33k, liabilities +$19k). Fix: cron now groups by
  user_id and writes one rollup per user; owner's Jul 23/24 rows recomputed
  from account_snapshots (attributed correctly all along): 64,761.58 /
  64,464.98. Other crons audited — briefs/nags iterate push_subscriptions
  users (demo has none), oura/plaid/loan key off owner-only rows. Clean.
- **Privacy mode fully removed** (owner request — the demo account replaces
  it): PrivacyToggle, PrivacyMasker, use-privacy.ts deleted; pre-paint
  localStorage script + .priv CSS + dummy-chart rendering (NetWorthChart /
  MonthlyBars) + all .priv classes stripped. The "View class demo" login
  button and demo account are untouched and stay live.

## Feature-request sweep (2026-07-24)

All three open feature_requests implemented and marked done:

- **DEXA trend line fixed.** Root causes: (1) estimate formula was
  (scale weight − DEXA lean)/weight — counted bone (~6 lb) + scale-vs-DEXA
  offset as fat, reading ~25.7% vs the real 15.7%; (2) duplicate Jul-21
  weigh-in (162.2 garble superseded by 176.7 logged next day) spiked the line.
  Now: weight rows dedupe per date (latest created_at wins — a re-log is a
  correction); estimate anchors to the latest prior scan's bf% with the
  nearest weigh-in as scale baseline, weight change counted as fat change
  (continuous at the anchor). Health page now renders the BodyFatChart
  (amber solid = verified scans, dashed blue = estimate) that existed in
  charts.tsx but was never wired in. fmtDayY adds year to non-current-year
  chart labels (DEXA series spans 2025-26). Verified in-browser via demo
  (2 demo dexa scans seeded to exercise the chart) + numerically vs prod data.
- **Smolov surplus toggle.** smolov user_setting gains surplus_off;
  smolovSurplusActive(settings, date) in lib/gym.ts = active only while
  phase==='running' AND not manually disabled (also fixes latent bug: briefs
  applied +400 even after program end). Toggle UI on Food banner + Smolov
  panel (POST /api/gym/smolov {action:'surplus', on}); chat tool
  set_smolov_surplus ("turn off the smolov surplus"). Exiting the program
  entirely was already possible (Exit mode ✕).
- **Persistent chat memory.** /api/chat replays the last 30 chat_messages
  rows (fetched before inserting the new message, leading assistant turns
  dropped, 4k chars/message cap) into the Claude call; system prompt tells
  the model the history is cross-session. History was always stored — it
  just was never sent.

## Class demo account (2026-07-22)

- "View class demo" button on /login → GET /api/demo signs into the shared
  demo user (DEMO_EMAIL/DEMO_PASSWORD env, demo@lifeos.fit) and lands on Home.
  RLS keeps it fully isolated from the owner's rows; DEMO badge in the shell.
- getOwner() now = owner OR demo (data routes; demo can click everything).
  getRealOwner() = strictly owner, used by: plaid/*, oura/*, push/subscribe,
  health/upload, gym/import, chat (demo gets a canned reply, no Claude calls).
- Seeded: 6 manual accounts (~$14k NW), 12mo net-worth snapshots, budgets,
  paychecks, 12 transactions (3 unreviewed), 3-day gym split with history,
  4 supplements, food/macros/water, 30d weight+Oura, daily_log, tasks, chat.
- Reseed anytime: recreate scripts/_tmp-demo pattern (idempotent wipe+seed).

## Plaid -> Google Sheets sync (2026-12-01, branch feat/sheets-sync)
Spec: `plaid-to-sheets-cursor-spec.md` (written in Claude Desktop). Sheet: "Finance" (Transactions + Balances tabs), bound Apps Script web app.
- Transactions: deltas since SYNC_START_DATE (2026-11-01) are queued in `sheet_outbox` during the normal `/transactions/sync` and drained after `syncAllItems`. Rows are deleted only when the sheet answers ok; LifeOS's own cursor is never held back by the sheet. One-time backfill: `npm run sync:sheet-backfill` (re-pulls via free `/transactions/get` for Plaid's detailed category).
- Balances: pushed after every full sync + hourly cron `/api/cron/sheets-balances` (7:00–23:59 ET, cached). `npm run sync:balances [-- --list-accounts | --dry-run | --realtime]` (needs `npm run dev`, or `--prod`).
- Owner decision 2026-11-30: LifeOS balances now use free `/accounts/get`; billed `/accounts/balance/get` only via `--realtime`.
- Owner decision 2026-12-01: SoFi vaults (Plaid subtype `cash management`: utilities fund "rent" ••4504, vacation "Flipping Money" ••4503) are never Liquid; script suggests Liquid for `checking` only. Owner tags his $100 utilities-vault contributions as Utilities in column D.
- Sheet time zone was America/Los_Angeles while the script writes America/New_York dates → every date showed a day early. Set the sheet to America/New_York (2026-12-01), cleared the bad history row, resent.
- Env: SHEETS_WEBHOOK_URL, SHEETS_SYNC_TOKEN, SYNC_START_DATE (set via `npm run sheets:token` / `npm run sheets:url -- <url>`). Must also be in Vercel prod env.
- After the first prod deploy, run `npm run sync:sheet-backfill -- --prod` once to cover transactions prod synced before the new code was live (idempotent).
- 2026-12-01 rent rule patch (v2.1, from Claude Desktop): Apps Script now suggests `Rent: roommate` for roommate Zelles and `Rent check` for the $3,100 check, using the sheet's Rent tab (named ranges ROOMMATES, RENT_TOTAL — names/amounts live in the sheet, never in code). Applied as a patch to the deployed Code.gs (web app version 2, same URL); testRentSuggest passed all 5 cases. App sends `check_number` per transaction as a backup signal.
- Owner: allowances are never transfers; don't backfill Oct/Nov allowance income.
