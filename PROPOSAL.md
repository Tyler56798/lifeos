# Final Project Proposal — LifeOS

## 1. What I'm building (one sentence)

A voice-first personal dashboard that aggregates my real finances, health data,
and to-dos into one web app, where a Claude-powered chat box turns plain-English
sentences ("weighed 176", "sold the boat for 300") into structured database
updates.

## 2. Who it's for / why I chose it

It's for exactly one user: me. I already track these things — net worth in a
spreadsheet, food in my head, tasks nowhere — and the friction of forms means I
stop doing it. I chose this project because (a) I will actually use it every day
after the class ends, which keeps me honest about whether features really work,
(b) it forces me to integrate real third-party APIs (Plaid for banking, Oura for
sleep, Claude for language and vision) rather than toy data, and (c) the
single-user constraint let me focus on depth — real bank sync, real PDF parsing,
real push notifications — instead of building login screens for imaginary users.

## 3. Core features (3–5)

1. **Voice chat router** — a chat box (fed by phone dictation) that routes each
   sentence to the right action via Claude tool-calling: log food with estimated
   macros/micros, log lifts and vitals, update account values, create tasks.
2. **Live net worth with a goal** — Plaid-linked banks + manual accounts + a
   student-loan amortization formula, snapshotted nightly and charted against a
   $100k goal with a projected completion date.
3. **Automatic budgeting** — transactions pulled and categorized automatically,
   with a review flow for splits, refunds, and roommate IOUs, and monthly
   category limits.
4. **Health tracking with real data sources** — Oura ring sync, blood-panel and
   DEXA PDFs parsed by Claude vision into charts, and a body-fat trend that
   interpolates between verified scans using daily weigh-ins.
5. **Accountability nag engine** — tasks carry commitments ("Saturday by 5");
   scheduled jobs escalate push notifications until I finish or reschedule, and
   my kept-promise rate is tracked.

## 4. What I don't know yet (honest)

- **Whether Claude can reliably parse messy voice dictation** into the right
  tool calls — garbled words, ambiguous amounts, multiple actions in one
  sentence. This is the riskiest part of the whole design.
- **Plaid in production** — I've never linked real banks through OAuth; I don't
  know how re-authentication, rate limits, or the free-tier item cap will behave.
- **iOS PWA push notifications** — Apple only allows web push for installed
  home-screen apps, and I don't know how reliable the nag engine will feel in
  practice.
- **Vercel cron limits** — I don't know if the free tier's scheduling limits can
  support a nag engine that needs to run every 30 minutes.
- **PDF extraction accuracy** — lab reports vary by vendor (Quest vs. Labcorp);
  I don't know how much cleanup Claude-vision output will need before it's
  chartable.
- **Scraping a car-value site (KBB)** for my truck's value may be too brittle to
  ship; I may fall back to manual updates or a depreciation formula.
