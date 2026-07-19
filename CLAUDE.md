# CLAUDE.md

## Read this first
This project is **LifeOS**, a single-user, voice-first personal life dashboard (money + health + accountability).
**Before doing any work, read `PROJECT_SPEC.md` in the repo root.** It is the source of truth for architecture, data model, features, integrations, and the phased build plan. Follow the phase order unless I tell you otherwise.

@AGENTS.md

## Stack (do not swap without asking)
- Frontend: Next.js (App Router) on Vercel, PWA-enabled
- DB/Auth/Storage: Supabase (Postgres, RLS, private buckets)
- Scheduled jobs: Vercel Cron
- LLM routing + vision: Claude API (model `claude-fable-5`)
- Charts: Recharts

## Hard rules
- **Single user only.** No public signup, no multi-tenant logic. Auth is locked to me.
- **Secrets never touch the frontend.** Plaid/Oura/Claude keys and tokens live in server env vars only, never in client code, never committed. Encrypt Plaid access tokens at rest.
- All third-party API calls (Plaid, Oura, Claude, KBB) go through server routes.
- Enable Row-Level Security on every Supabase table, scoped to my user_id.
- Uploaded PDFs (blood panels, DEXA) go in a private Supabase Storage bucket.

## Working style
- Build in vertical slices, one phase at a time. Get each phase working before starting the next.
- When a task needs a value I haven't provided (loan APR, budget limits, app name, etc.), ask instead of guessing.
- Keep a running list of assumptions you made in a comment or a `NOTES.md`.
- Prefer small, reviewable commits over large ones.

## Environment
- OS: Windows, shell is PowerShell.
- Package manager: npm (unless I say otherwise).
- Deploys to Vercel; Supabase connected via connection string.

## Current status
Starting from scratch. First target: **Phase 0 (skeleton)** from PROJECT_SPEC.md — Next.js + Supabase + Vercel wired up, single-user auth, empty dashboard shell, PWA manifest + service worker.
