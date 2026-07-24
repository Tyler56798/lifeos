# Weekly Log — LifeOS final project

Build log for the final-project sprint, plus notes on how I worked with AI.
The fine-grained decision record (exact values, assumptions, incidents) lives in
[`NOTES.md`](NOTES.md); this file is the narrative + AI-collaboration summary.

## Day-by-day

**Jul 19 (46 commits)** — Scaffolded the app (Next.js + Supabase + single-user
auth gate + PWA shell), then built Phases 1–4 of the spec in vertical slices:
manual accounts and the Claude chat router; Plaid link/exchange/sync with
encrypted tokens and a nightly cron; the transaction review flow (categories,
learned merchant rules, transfers, refunds, splits, family receivables); the
net-worth chart with the $100k projection; the health page with voice logging,
Oura OAuth + sync, and Claude-vision extraction of blood-panel/DEXA PDFs.
Redesigned the whole UI to a sidebar layout in the afternoon.

**Jul 20 (5 commits)** — Phase 5: water tracking, web push, the nag-engine cron
with commitment/reschedule mechanics, and the roommate-payable flow for split
income.

**Jul 21 (24 commits)** — Gym page (my real 6-day split imported from my notes,
set check-off, progressive overload), Smolov Jr mode with rep-earned weekly
jumps, Phase 6 (daily log + alcohol/readiness correlations), morning/nightly
brief pushes, a mobile pass, and five iterations of a "privacy mode" for
demoing the app in class without exposing my finances. Deployed to production.

**Jul 22 (1 commit)** — Replaced privacy mode's purpose with a proper class demo:
a one-click demo account seeded with fake data, isolated by Row-Level Security,
with the costly routes (Claude/Plaid/Oura) locked to the owner.

**Jul 24 (5 commits)** — Worked through my in-app feature-request backlog: fixed
the DEXA body-fat trend (the old formula counted bone mass as fat and a
duplicate weigh-in spiked the chart), added a toggle for Smolov's +400 kcal
surplus, and gave the chat persistent memory across sessions. Then diagnosed a
real production bug — my net worth jumped $14k because the nightly snapshot cron
summed *all* users' accounts (mine + the demo account's fake money) into one
row — fixed the cron to roll up per user, repaired the corrupted rows, and
removed the now-redundant privacy mode entirely.

## AI collaboration

I built this project with **Claude Code** as a pair programmer — the repo is
open about that (`CLAUDE.md` and `AGENTS.md` are the standing instructions I
wrote for it; commits it authored carry a `Co-Authored-By` trailer). Claude
wrote the majority of the code; my job was direction, review, testing, and
domain truth. The division of labor that worked: I owned *what* and *whether
it's right*; Claude owned *how*.

**Representative prompts I used (paraphrased from the real sessions):**

- *"Read PROJECT_SPEC.md and build Phase 1 — manual accounts, net-worth total,
  chat routing for update_manual_account / create_task."* (the spec-driven
  pattern I used for every phase)
- *"Nutrition targets should be true optimal intakes, not FDA minimums — e.g.
  vitamin D 2000 IU, vitamin C ~400mg. Treat sodium and iron as limits."*
- *"Splitting an income inflow should count only my share as income and add the
  rest to an 'I owe roommate' liability that clears when my Zelle goes out."*
- *"Add a class demo: one button on the login page, fake seeded data, and make
  sure it can't touch my real rows or spend money on my API keys."*
- *"Why is a net-worth change of 13k showing when that's not the case?"* (which
  led to finding the multi-user cron bug)

**What I changed after reading AI's output (the important part):**

- **Rejected its first four privacy-mode designs.** Blur was unreadable in v1,
  scaled wrong in v2, asterisks looked fake in v3, blurred charts still leaked
  shapes in v4. I kept pushing until v5 rendered format-preserving fake numbers
  and randomized chart series — then, once the demo account existed, I had the
  whole feature deleted as redundant.
- **Caught a rendering bug it reported as done.** Chart bars rendered invisible
  because a color palette was imported from a client module into a server
  component. After that I made "verify it in a real browser before saying done"
  a standing rule in the repo instructions, and later work (masking, DEXA chart)
  was screenshot-verified.
- **Corrected its financial modeling.** Its first monthly model treated spending
  as negative income; I redefined the convention (income = income events only,
  investment moves are neither income nor expense) and had it rebuilt.
- **Supplied ground truth it couldn't know:** real loan APR/payment, budget
  limits, my actual gym split and 1RM, which nutrition targets to use, and the
  judgment call that a duplicate weigh-in (162.2 lb next to 176.7 lb) was a
  dictation error, not data.
- **Set hard guardrails it had to work inside:** no production deploys without
  my approval, secrets never in the frontend, RLS on every table, single-user
  auth only.

The honest summary: AI made this project's *scope* possible in one week, but
every feature shipped only after I tested it against my real data and pushed
back on what was wrong — the git history above is largely a record of those
iterations.
