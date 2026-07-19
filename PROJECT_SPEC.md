# Personal Life OS — Project Specification

> Working title: **LifeOS** (rename freely). This document is the single source of truth for building the app. It is written to be dropped into a Claude Code / Cursor session as the kickoff brief. Treat it as the project's `CLAUDE.md` seed.

---

## 1. What this is

A single-user, voice-first personal life dashboard. It does three big jobs:

1. **Money** — aggregates every account into one live net-worth view with goals, projections, and automatic budgeting.
2. **Health & fitness** — logs body metrics, wearable data, lab results, and supplement/compound cycles over time.
3. **Accountability** — a voice-driven to-do list that nags until tasks are done or explicitly rescheduled.

The connective tissue is a **chat box** the user talks into (via Wispr Flow on mobile). Everything — logging macros, updating an account, adding a task, requesting a new feature — is spoken into that box, sent to the Claude API, and routed to the right action via tool calling. The user should rarely touch a form.

**This is built for one user (the owner). It is not multi-tenant. Do not build public signup.** Lock auth to a single account.

---

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | Next.js (App Router) on **Vercel** | PWA-enabled (installable to iOS home screen — required for push) |
| Backend / DB | **Supabase** (Postgres) | Auth, Row-Level Security, Storage for uploaded PDFs |
| Serverless API | Next.js route handlers on Vercel | Plaid calls, Claude calls, Oura sync, webhook receivers |
| Scheduled jobs | **Vercel Cron** | Daily net-worth snapshot, supplement reminders, nag engine, task deadline checks |
| Heavy browser job | **Separate worker** (Railway/Render, or Browserless.io) | KBB scraping — can exceed Vercel function timeout, so run it off-Vercel and write results back to Supabase |
| LLM | **Claude API (Fable 5 / claude-fable-5)** | Chat routing via tool use, plus vision for parsing uploaded lab/DEXA PDFs |
| Voice input | **Wispr Flow (mobile)** | Types transcription into the chat box. No API integration needed — it just fills the text field. |
| Push | **Web Push API + service worker** (PWA) | See §9 for the iOS caveat |
| Charts | Recharts (or Chart.js) | Net worth over time, weight/body-fat, correlations |

**Why this stack:** the owner already deploys to Vercel via Claude Code skills and connects Supabase with one line, so the whole build → deploy loop stays automated.

---

## 3. Core architecture — the "brain"

```
[Wispr Flow voice] → [Chat box in app] → POST /api/chat
        → Claude API (tool use)
        → routes to one or more tool handlers
        → writes to Supabase
        → returns confirmation to the chat + optional push
```

The chat endpoint hands Claude a set of **tools** (functions). Claude decides which to call based on what the user said. Example utterances and the tool they trigger:

- "Log 180g protein, 60g fat, 220g carbs today" → `log_macros`
- "Boat is now worth 300" → `update_manual_account`
- "I sold the boat, money's in SoFi, zero out the boat" → `update_manual_account` (boat → 0) + trigger `refresh_plaid_account` (SoFi) to confirm the deposit landed
- "Add a task: file insurance claim, high priority, because the deadline is Friday" → `create_task`
- "I'll do the taxes Saturday by 5" → `set_task_commitment`
- "Add a feature idea: dark mode for the dashboard" → `add_feature_request`
- "Blood pressure 118 over 76 this morning" → `log_health_metric`
- "Took bromantane and 5mg tadalafil today" → `log_supplement_intake`

Claude should always respond in the chat with a short confirmation of what it recorded, and ask for clarification only when a value is genuinely ambiguous.

### Tool list (implement as Claude tool definitions)

- `update_manual_account(account_id, new_value, note?)`
- `refresh_plaid_account(item_id)` — pulls latest balances
- `create_task(title, reason, priority, deadline?)`
- `set_task_commitment(task_id, committed_datetime)`
- `complete_task(task_id)`
- `reschedule_task(task_id, new_committed_datetime)` — the ONLY way to dismiss a nag besides completing
- `add_feature_request(title, detail, priority)`
- `log_macros(date, protein_g, carbs_g, fat_g, calories?)`
- `log_health_metric(type, value, unit, date)` — blood pressure, body weight, resting HR, etc.
- `log_workout(date, type, detail)`
- `log_supplement_intake(compound, dose, unit, date)`
- `log_daily(date, drank_alcohol_bool, notes?)`
- `upload_lab_or_dexa(file_ref, kind)` — stores file + extracts values via Claude vision
- `set_goal(kind, target_value, target_date)`

---

## 4. Data model (Supabase / Postgres)

Enable Row-Level Security on every table; scope all rows to the single owner's `user_id`.

**Accounts & net worth**
- `accounts` — `id, name, type (asset|liability), source (plaid|manual|formula|kbb), plaid_item_id?, current_value, last_updated, is_stale_after_days`
- `account_snapshots` — `id, account_id, value, captured_at` (daily history per account)
- `net_worth_snapshots` — `id, total_assets, total_liabilities, net_worth, captured_at` (daily rollup for the trend chart)
- `plaid_items` — `id, institution_name, access_token (encrypted), item_id, products[]`
- `transactions` — `id, account_id, date, amount, merchant, plaid_category, budget_category` (from Plaid Transactions)

**Budget & goals**
- `budgets` — `id, category, monthly_limit`
- `goals` — `id, kind (net_worth|monthly_income), target_value, target_date, created_at`
- `income_events` — `id, date, amount, source` (flipping deposits to Vanguard, parental allowance, etc.)

**Health & fitness**
- `health_metrics` — `id, type (weight|blood_pressure_sys|blood_pressure_dia|resting_hr|...), value, unit, date`
- `macros` — `id, date, protein_g, carbs_g, fat_g, calories`
- `workouts` — `id, date, type, detail`
- `oura_daily` — `id, date, readiness, sleep_score, hrv, resting_hr, ...` (synced from Oura API)
- `blood_panels` — `id, date, file_ref, extracted_json` (marker → value pairs)
- `dexa_scans` — `id, date, body_fat_pct, lean_mass, fat_mass, file_ref`

**Supplements / compounds**
- `compounds` — `id, name, default_dose, unit, schedule_json (e.g. weekdays-only), cycle_weeks_on, cycle_weeks_off`
- `supplement_intake` — `id, compound_id, dose, unit, date`
- `tolerance_breaks` — `id, compound_id, break_start, break_end` (computed from cycle rules)

**Tasks & accountability**
- `tasks` — `id, title, reason, priority (high|med|low), status (open|committed|done), deadline?, created_at, completed_at`
- `task_commitments` — `id, task_id, committed_datetime, kept_bool, created_at` (history of promises — captures reschedules)
- `feature_requests` — `id, title, detail, priority, status, created_at`

**Daily log**
- `daily_log` — `id, date, drank_alcohol, notes` (plus anything else worth correlating)

---

## 5. Feature modules

### 5.1 Net worth aggregation

Assets minus liabilities, each account tagged by how it updates:

| Account | Source | Mechanism |
|---|---|---|
| Amex | Plaid | Liabilities product |
| 3 Chase cards | Plaid | One Chase login = **one Item**, all 3 cards |
| JetBlue / Barclays | Plaid | Liabilities |
| SoFi | Plaid | Balance / Transactions |
| Vanguard (stocks + MM cash) | Plaid | Investments |
| Student loan (College Avenue) | **Formula** | Amortization (see §5.2) |
| Truck | **KBB scrape** | Monthly scheduled browse (see §7.3) |
| Boat ($350, → 0 when sold) | Manual | Chat-updatable |
| Cash | Manual | Chat-updatable |
| Popup Bagels (~$10k) | Manual | Chat-updatable |
| Franchise group (via dad) | Manual | Chat-updatable |
| Flipping inventory (PC, nightstands, etc.) | Manual | Chat-updatable line items |
| Last month's rent | Manual | Chat-updatable |

Every account carries a `last_updated` timestamp. Manual accounts show a **staleness badge** and can trigger a gentle nudge when older than their `is_stale_after_days`, so the net-worth total is always trustworthy.

**Sell-flow example** the chat must handle end-to-end: "Sold the boat for $300, it's in SoFi" → set boat account to 0, refresh SoFi via Plaid to confirm the deposit, log the delta, respond with the new net worth.

### 5.2 Student loan — amortization formula

No API. Store `principal, apr, fixed_monthly_payment` once. Autopay is on, so recompute monthly with no manual input:

```
interest_this_month = balance * (apr / 12)
principal_paid      = fixed_monthly_payment - interest_this_month
new_balance         = balance - principal_paid
```

Run on a monthly cron; write the new balance to the account + snapshot.

### 5.3 Budgeting

Pull Plaid **Transactions**, map `plaid_category` → your `budget_category`, and total spend per category per month against `budgets` limits (rent, food, etc.). Show progress bars and overspend flags. Because Plaid categorizes automatically, this needs almost no manual entry. Track income separately via `income_events` (flipping proceeds landing in Vanguard, parental allowance).

### 5.4 Goals & projections

Two goals to start:
- **Net worth: $100,000 by next May** (age 22).
- **Income: $10,000 / month.**

For each: chart actual vs. a **goal line**, show a **projected completion date** at the current slope, and an **ahead/behind** indicator. Net-worth goal overlays the trend chart; income goal charts monthly income vs. target. This is the emotional core of the money side — make it prominent on the dashboard.

### 5.5 Health & fitness

- **Body weight** every morning (chat or quick tap) → weight trend chart.
- **Blood pressure**, resting HR, other metrics → `health_metrics`.
- **Workouts** → logged and shown on a calendar/streak.
- **Macros** → daily log, dictated.
- **Oura** → OAuth2 sync (see §7.2): readiness, sleep, HRV, resting HR.
- **Blood panels** → upload PDF to Supabase Storage; Claude vision extracts marker→value pairs into `blood_panels.extracted_json`; chart markers over time.
- **DEXA scans** → upload PDF; extract body-fat %, lean mass, fat mass.

**Body-fat charting (signature feature):** plot body fat over time using **verified DEXA points** as anchors, with an **interpolated estimate line** between scans driven by weight change. Show true muscle gain vs. fat gain/loss between DEXA dates. Visually distinguish verified points (solid) from estimates (dashed).

### 5.6 Supplement & compound cycles

Each `compound` has a schedule and cycle rule (e.g. **bromantane weekdays only**; **MK-677 X weeks on / Y weeks off**). The app shows a **"take today" list** each morning and **flags upcoming tolerance breaks**. Log intake by voice ("took bromantane and my peptide"). Adjust dosages by voice too. Compute `tolerance_breaks` from the cycle rules and surface reminders via push.

> Note: this tracks the owner's personal regimen for their own reference. It is a logging/scheduling tool, not medical advice; keep it descriptive.

### 5.7 Voice chat router

The chat box (§3) is the primary interface. Wispr Flow on mobile fills it. Claude parses and routes. Keep a running chat transcript so the owner can scroll back through what was logged.

### 5.8 To-do accountability nag engine

Spoken tasks carry a **reason** and **priority**. The nag engine (cron job) drives escalating push notifications:

- **Priority tiers** decide cadence. High = aggressive; low = once/day max. (Prevents notification fatigue → prevents the owner muting everything.)
- **Commitment mechanic:** saying "Saturday by 5" locks a `task_commitment`. A notification **cannot be silently dismissed** — the owner must either `complete_task` or `reschedule_task` (name a new time). That re-commit requirement is what turns reminders into accountability.
- **Escalation curve:** gentle before deadline → sharper approaching it → **most aggressive after a missed committed time** (a broken promise ≠ a not-yet-due task).
- **Off-ramp + quiet hours:** nagging stops instantly on completion or reschedule, and respects sleep hours (no overnight pings).
- Track a **kept-commitment rate** over time as a correlation input.

### 5.9 Feature-request backlog

A separate voice dump: "add a feature idea…" → `feature_requests` table. This becomes the build backlog for the app itself (dogfooding). Show it as a simple prioritized list.

### 5.10 Correlations & daily log

A `daily_log` captures things like **drank alcohol (y/n)** plus notes. Once enough history exists, chart any two series together: drinking nights vs. next-day Oura readiness, bromantane days vs. weight trend, kept-commitment rate vs. net-worth progress, etc.

---

## 6. Notifications (Web Push / PWA)

- Implement as a PWA with a service worker and the Web Push API (VAPID keys).
- **iOS caveat (critical):** on iPhone, push only works if the app is **Added to Home Screen** — a normal Safari tab cannot receive push. Prompt the owner to install it. Plan email as an optional fallback channel.
- Notification types: nag engine, supplement/tolerance-break reminders, morning weigh-in, weekly truck-mileage prompt, stale-manual-account nudges.

---

## 7. Integrations — setup detail

### 7.1 Plaid
- Use the **free Trial plan**: real production data, up to **10 Items**, bundles Balance, Transactions, Liabilities, Investments. The owner's ~5 logins (Amex, Chase, Barclays, SoFi, Vanguard) fit free → **$0**.
- Flow: Plaid Link (frontend) → exchange public_token for access_token (server) → store encrypted in `plaid_items`.
- Pull Liabilities for cards + Balance/Investments for SoFi/Vanguard on a schedule and on-demand via chat.
- Handle Vanguard OAuth occasionally re-prompting for re-auth.

### 7.2 Oura
- OAuth2 (personal tokens deprecated Dec 2025). Register an app, get Client ID/Secret, store the owner's token.
- Requires active Oura membership for Gen3 API access.
- Nightly cron pulls daily readiness/sleep/HRV/resting HR into `oura_daily`.

### 7.3 KBB truck value (no official API)
- Store the truck's fixed attributes (year/make/model/trim/zip). Monthly, the app **prompts for current mileage** (push), then a **scheduled browser job** navigates KBB, enters the details, and scrapes the value into the truck account.
- Run this on the **separate worker** (Railway/Render/Browserless), not a Vercel function (browser sessions can exceed the timeout). Write the result back to Supabase.
- Expect occasional breakage if KBB changes their page; treat the scraper as the one maintenance-prone piece. Store each result as an estimate.

### 7.4 Wispr Flow
- No integration work. Owner uses Wispr Flow on mobile to dictate into the chat box. Just make sure the chat input is a standard, focusable text field that plays well with mobile keyboards/dictation.

---

## 8. Security & privacy

- **Single user.** No public signup. Supabase Auth locked to the owner; RLS on every table.
- **Secrets** (Plaid access tokens, Oura tokens, Claude key, VAPID keys) live in server env vars / Supabase Vault — never in the frontend bundle, never committed.
- Encrypt Plaid `access_token` at rest.
- Uploaded PDFs (labs, DEXA) in a private Supabase Storage bucket with RLS.
- All Plaid/Claude/Oura calls go through server routes so keys never reach the browser.

---

## 9. Environment variables (starter list)

```
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Claude
ANTHROPIC_API_KEY=
CLAUDE_MODEL=claude-fable-5

# Plaid
PLAID_CLIENT_ID=
PLAID_SECRET=
PLAID_ENV=production

# Oura
OURA_CLIENT_ID=
OURA_CLIENT_SECRET=

# Web Push (VAPID)
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=

# KBB worker (separate service)
KBB_WORKER_URL=
KBB_WORKER_SECRET=
```

---

## 10. Phased build plan

Build in vertical slices so there's always something working. Recommended order:

**Phase 0 — Skeleton**
- Next.js + Supabase + Vercel wired up, single-user auth, empty dashboard shell, PWA manifest + service worker.

**Phase 1 — Manual net worth + chat router (the core loop)**
- `accounts` table with manual + formula accounts, net-worth total, daily snapshot cron.
- Chat box → Claude tool routing for `update_manual_account`, `create_task`, `add_feature_request`.
- Student-loan amortization formula.
- **Milestone:** you can talk to the app and watch net worth update.

**Phase 2 — Plaid**
- Plaid Link + Liabilities/Balance/Investments for the 5 institutions.
- Transactions → budgeting categories and limits.

**Phase 3 — Goals & charts**
- Net-worth-over-time chart with $100k goal line + projection.
- $10k/month income goal tracking.

**Phase 4 — Health & fitness**
- Weight/BP/workout/macro logging via chat.
- Oura sync.
- PDF upload + Claude-vision extraction for blood panels & DEXA.
- Body-fat verified-vs-interpolated chart.

**Phase 5 — Supplements + accountability**
- Compound schedules, "take today" list, tolerance-break reminders.
- To-do nag engine with commitment/re-commit mechanic, priority tiers, escalation, quiet hours.

**Phase 6 — Correlations + polish**
- Daily log (drank y/n etc.), correlation charts, kept-commitment rate, notification tuning.

---

## 11. Open decisions / assumptions to confirm

- App name (placeholder: LifeOS).
- KBB worker host (Railway vs. Render vs. Browserless) — pick when you reach Phase 4/§7.3.
- Exact budget categories and monthly limits.
- Student loan principal, APR, and monthly payment values.
- Whether to add email as a push fallback.
- Oura membership is active (required for API).

---