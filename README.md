# LifeOS

A single-user, voice-first personal life dashboard that runs my money, health, and
accountability in one place. I talk to it — "weighed 176 this morning", "had 300g
potatoes and two eggs", "boat sold for 300, it's in SoFi" — and a Claude-powered
router turns that sentence into database writes: food logs with estimated macros
and micronutrients, account updates, tasks with deadlines that nag me until they're
done. Bank balances and transactions sync automatically from Plaid, sleep and
readiness sync from my Oura ring, and uploaded blood-panel / DEXA PDFs are parsed
by Claude vision into chartable data.

**Live site:** <https://lifeos-five-sigma.vercel.app>

## How to use it

This is a private, single-user app — sign-in is locked to the owner. To try it:

1. Open the [live site](https://lifeos-five-sigma.vercel.app) — you'll land on the login page.
2. Click **"View class demo — sample data, no sign-in"**. That signs you into an
   isolated demo account seeded with realistic fake data (accounts, transactions,
   a gym split, food logs, sleep scores). Row-Level Security keeps it fully
   separated from my real data, and the expensive integrations (Claude chat,
   Plaid, Oura, PDF extraction) are owner-only, so the demo can't spend anything.
3. Click around: **Home** (net worth + open tasks), **Finance** (net-worth trend
   with a $100k goal projection, monthly income/expense bars, budgets,
   transaction review), **Health Data** (weight, blood pressure, DEXA body-fat
   chart, correlations), **Food & Supplements** (macro/micro bars vs. daily
   targets, supplement stack, water tracker), **Gym** (6-day split with set
   check-off and progressive-overload hints).

In the real (owner) account, the chat bubble in the top bar is the primary
interface — voice dictation goes in, confirmations come back, and every page
updates.

## Core features

- **Voice chat router** — one text box, ~20 Claude tools behind it (log food /
  water / lifts / vitals, update accounts, create tasks, set goals). The chat
  remembers prior conversations across sessions.
- **Net-worth aggregation** — 5 bank logins via Plaid + manual accounts + an
  amortization formula for my student loan, snapshotted nightly, charted against
  a $100,000 goal with a projected completion date.
- **Automatic budgeting** — Plaid transactions auto-categorized with learned
  merchant rules, split/refund/roommate-IOU flows, monthly limits with progress bars.
- **Health tracking** — Oura sync, morning weigh-ins, blood-pressure per arm,
  Claude-vision extraction of blood-panel and DEXA PDFs, and a body-fat chart
  that anchors verified DEXA scans and estimates between them from weight change.
- **Accountability engine** — tasks carry a reason and priority; a cron-driven
  nag engine escalates push notifications until a task is completed or
  rescheduled to a new committed time. Kept-commitment rate is tracked.

## Run locally

```bash
npm install
cp .env.example .env.local   # then fill in Supabase values
npm run dev
```

Open <http://localhost:3000> — you'll be redirected to `/login`. Sign in with the
owner account created in the Supabase dashboard (or use the demo button).

## Stack

Next.js 16 (App Router) · Supabase (Postgres / Auth / Storage / RLS) · Vercel
(hosting + 8 cron jobs) · Claude API (tool use + vision) · Plaid · Oura API ·
Recharts · PWA (installable, Web Push)

## Repo docs

- [`PROPOSAL.md`](PROPOSAL.md) — the project proposal (what/who/features/unknowns)
- [`PROJECT_SPEC.md`](PROJECT_SPEC.md) — the full build spec: architecture, data model, phased plan
- [`WEEKLY_LOG.md`](WEEKLY_LOG.md) — build log by day + AI-collaboration notes
- [`NOTES.md`](NOTES.md) — running decisions, values, assumptions, and incident log
