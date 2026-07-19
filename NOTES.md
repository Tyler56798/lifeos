# NOTES.md — decisions, provided values, and assumptions

Running log per CLAUDE.md. Updated 2026-07-19 end-of-day (Phases 0–4 complete, Phase 5 half-built).

## STATUS — pick up here (2026-07-19)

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

**Next up (Phase 5 remainder)**:
1. Nag engine: task commitments (set_task_commitment/reschedule_task chat
   tools), escalation tiers, quiet hours, kept-commitment rate.
2. Web Push (VAPID keys already in env): push_subscriptions table, SW push
   handlers exist in public/sw.js; wire subscribe UI + cron-driven sends
   (nags, supplement reminders, morning weigh-in, monthly truck prompt).
3. Owner may pick different Finance icon / logo mark (ideas offered; interim:
   chart-line + pulse-badge).

**Then Phase 6**: daily_log (alcohol y/n), correlation charts, kept-commitment
rate, phone-sizing pass, notification tuning.

**Open items**: owner has duplicate Aug-19-2025 blood panel (can delete via UI).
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
