# LifeOS

Single-user, voice-first personal life dashboard: money, health, accountability.
See `PROJECT_SPEC.md` for the full spec and `NOTES.md` for decisions/assumptions.

## Run locally

```bash
npm install
cp .env.example .env.local   # then fill in Supabase values
npm run dev
```

Open http://localhost:3000 — you'll be redirected to `/login`. Sign in with the
owner account created in the Supabase dashboard.

## Stack

Next.js 16 (App Router) · Supabase (Postgres/Auth/Storage) · Vercel (+ Cron) ·
Claude API · Recharts · PWA (installable, Web Push)
