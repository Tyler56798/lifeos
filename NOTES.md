# NOTES.md — decisions, provided values, and assumptions

Running log per CLAUDE.md. Updated as of 2026-07-19 (Phase 0).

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
