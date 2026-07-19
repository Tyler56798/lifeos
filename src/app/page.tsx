import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SignOutButton } from "@/components/sign-out-button";
import { ChatPanel } from "@/components/chat-panel";
import { PlaidLinkButton, SyncButton } from "@/components/plaid-link-button";
import { ReceivableNotice } from "@/components/receivable-notice";
import { NetWorthChart, MonthlyBars } from "@/components/charts";
import { netWorthTotals, isStale, usd, type Account } from "@/lib/finance";

export const dynamic = "force-dynamic";

function monthStartET(): string {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return today.slice(0, 7) + "-01";
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const monthStart = monthStartET();
  const [
    { data: accounts },
    { data: tasks },
    { data: features },
    { data: chat },
    { data: budgets },
    { data: monthTx },
    { data: monthIncome },
    { data: monthSnaps },
    { data: plaidItems },
    { count: unreviewedCount },
  ] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type, source, current_value, metadata, is_stale_after_days, last_updated")
      .order("type")
      .order("current_value", { ascending: false }),
    supabase
      .from("tasks")
      .select("id, title, reason, priority, status, deadline")
      .neq("status", "done")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("feature_requests")
      .select("id, title, priority, status")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("chat_messages")
      .select("id, role, content")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("budgets")
      .select("category, monthly_limit, behavior")
      .order("monthly_limit", { ascending: false, nullsFirst: false }),
    supabase
      .from("transactions")
      .select("amount, budget_category, my_share")
      .gte("date", monthStart)
      .gt("amount", 0),
    supabase.from("income_events").select("amount, date"),
    supabase
      .from("net_worth_snapshots")
      .select("net_worth, captured_at")
      .order("captured_at"),
    supabase
      .from("plaid_items")
      .select("id, institution_name, last_synced")
      .order("institution_name"),
    supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("reviewed", false),
  ]);

  const allIncome = monthIncome ?? [];
  const allSnaps = monthSnaps ?? [];
  const incomeMTD = allIncome
    .filter((r) => r.date >= monthStart)
    .reduce((s, r) => s + Number(r.amount), 0);
  // Only behavior='expense' categories count toward spending; transfers,
  // passthroughs (rent received, friends payback), business, and refunds don't.
  const expenseCategories = new Set(
    (budgets ?? []).filter((b) => b.behavior === "expense").map((b) => b.category)
  );
  const spendByCategory = new Map<string, number>();
  let variableSpend = 0;
  let uncategorizedSpend = 0;
  for (const t of monthTx ?? []) {
    // Split charges count only my share; the rest is in 'Friends owe me'
    const spend = Number(t.my_share ?? t.amount);
    if (t.budget_category && expenseCategories.has(t.budget_category)) {
      spendByCategory.set(
        t.budget_category,
        (spendByCategory.get(t.budget_category) ?? 0) + spend
      );
      variableSpend += spend;
    } else if (!t.budget_category) {
      uncategorizedSpend += spend;
    }
  }
  // Fixed budgets (rent) count as their flat monthly amount, never from
  // transactions — the owner fronts the full check and is repaid.
  const fixedSpend = (budgets ?? [])
    .filter((b) => b.behavior === "fixed")
    .reduce((s, b) => s + Number(b.monthly_limit ?? 0), 0);
  const expensesMTD = variableSpend + fixedSpend;
  const thisMonthSnaps = allSnaps.filter((s) => String(s.captured_at) >= monthStart);
  const nwChangeMTD =
    thisMonthSnaps.length >= 2
      ? Number(thisMonthSnaps[thisMonthSnaps.length - 1].net_worth) -
        Number(thisMonthSnaps[0].net_worth)
      : null;

  // ---- Chart datasets ----
  // One point per day (last snapshot of the day)
  const byDay = new Map<string, number>();
  for (const s of allSnaps) {
    byDay.set(String(s.captured_at).slice(0, 10), Number(s.net_worth));
  }
  const dayKeys = [...byDay.keys()].sort();
  const spanDays =
    dayKeys.length >= 2
      ? (new Date(dayKeys[dayKeys.length - 1]).getTime() - new Date(dayKeys[0]).getTime()) / 86400000
      : 0;
  const fmtDay = (d: string) => {
    const dt = new Date(d + "T12:00:00");
    if (spanDays > 200) {
      // "Sep '22" — apostrophe so the year never reads as a day-of-month
      return `${dt.toLocaleDateString("en-US", { month: "short" })} '${String(dt.getFullYear()).slice(2)}`;
    }
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  const nwPoints = dayKeys.map((d) => ({ date: fmtDay(d), netWorth: byDay.get(d)! }));

  // Exponential-pace projection toward the $100k goal: fit ln(net worth) over
  // the last ~2 years so compounding growth (not the 4-year average) sets the
  // pace, weighted naturally toward the recent trajectory.
  const GOAL_VALUE = 100000;
  const GOAL_DATE = "May 31, 2027";
  let projection: { date: string; onTrack: boolean } | null = null;
  {
    const cutoff = Date.now() / 86400000 - 730;
    const recent = dayKeys.filter(
      (d) => new Date(d).getTime() / 86400000 >= cutoff && byDay.get(d)! > 0
    );
    if (recent.length >= 5) {
      const xs = recent.map((d) => new Date(d).getTime() / 86400000);
      const ys = recent.map((d) => Math.log(byDay.get(d)!));
      const n = xs.length;
      const mx = xs.reduce((a, b) => a + b, 0) / n;
      const my = ys.reduce((a, b) => a + b, 0) / n;
      const growthRate =
        xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) /
        (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1); // per-day log growth
      const currentNw = byDay.get(recent[recent.length - 1])!;
      if (growthRate > 0.00001 && currentNw < GOAL_VALUE) {
        const daysToGoal = Math.log(GOAL_VALUE / currentNw) / growthRate;
        const eta = new Date((xs[n - 1] + daysToGoal) * 86400000);
        projection = {
          date: eta.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
          onTrack: eta.getTime() <= new Date("2027-05-31").getTime(),
        };
      } else if (currentNw >= GOAL_VALUE) {
        projection = { date: "already there", onTrack: true };
      }
    }
  }

  // Monthly bars: month-over-month net-worth change, and income vs $10k.
  // Months before app tracking (July 2026) use NW change as the income proxy
  // (owner convention); real income_events take over from July 2026.
  const TRACKING_MONTH = "2026-07";
  const fmtMonth = (m: string) => {
    const dt = new Date(m + "-15T12:00:00");
    return `${dt.toLocaleDateString("en-US", { month: "short" })} '${String(dt.getFullYear()).slice(2)}`;
  };

  // One-off corrections: gifts that moved net worth but weren't earned
  // (the truck from Dad, Aug 2025). Applied to both the monthly-change and
  // income-proxy bars so a windfall doesn't skew the charts.
  const GIFT_ADJUSTMENTS: Record<string, number> = { "2025-08": -23200 };

  const monthEnd = new Map<string, number>();
  for (const d of dayKeys) monthEnd.set(d.slice(0, 7), byDay.get(d)!);
  const monthKeys = [...monthEnd.keys()].sort();
  const changeByMonth = new Map<string, number>();
  for (let i = 1; i < monthKeys.length; i++) {
    const m = monthKeys[i];
    const delta = monthEnd.get(m)! - monthEnd.get(monthKeys[i - 1])!;
    changeByMonth.set(m, delta + (GIFT_ADJUSTMENTS[m] ?? 0));
  }
  const nwChangeBars = [...changeByMonth.entries()]
    .slice(-12)
    .map(([m, v]) => ({ month: fmtMonth(m), value: v }));

  const incomeByMonth = new Map<string, number>();
  for (const r of allIncome) {
    const m = String(r.date).slice(0, 7);
    incomeByMonth.set(m, (incomeByMonth.get(m) ?? 0) + Number(r.amount));
  }
  // Pre-tracking income proxy = adjusted monthly NW change (gift-corrected above)
  const incomeCombined = new Map<string, number>();
  for (const [m, v] of changeByMonth) {
    if (m < TRACKING_MONTH) incomeCombined.set(m, v);
  }
  for (const [m, v] of incomeByMonth) if (m >= TRACKING_MONTH) incomeCombined.set(m, v);
  const incomeBars = [...incomeCombined.entries()]
    .sort()
    .slice(-12)
    .map(([m, v]) => ({ month: fmtMonth(m), value: v }));

  // Receivables (parents, friends): itemized breakdown + pending confirmations
  type RecvMeta = {
    applied?: string[];
    pending_clear?: { tx_id: string; amount: number; date: string; label: string };
  };
  const receivableSections = [];
  for (const name of ["Parents owe me", "Friends owe me"]) {
    const account = (accounts ?? []).find((a) => a.name === name);
    if (!account) continue;
    const meta = (account.metadata ?? {}) as RecvMeta;
    if (Number(account.current_value) <= 0 && !meta.pending_clear) continue;
    const appliedIds = meta.applied ?? [];
    const { data: items } = appliedIds.length
      ? await supabase
          .from("transactions")
          .select("id, date, merchant, name, amount")
          .in("plaid_transaction_id", appliedIds)
          .order("date", { ascending: false })
      : { data: [] };
    receivableSections.push({ name, value: Number(account.current_value), meta, items: items ?? [] });
  }

  const accountList = (accounts ?? []) as Account[];
  const totals = netWorthTotals(accountList);
  const assets = accountList.filter((a) => a.type === "asset");
  const liabilities = accountList.filter((a) => a.type === "liability");
  const chatMessages = (chat ?? []).reverse() as {
    id: string;
    role: "user" | "assistant";
    content: string;
  }[];
  const dbReady = accounts !== null;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
        <div className="flex items-baseline gap-4">
          <h1 className="text-lg font-semibold tracking-tight">LifeOS</h1>
          <nav className="flex gap-4 text-xs text-neutral-400">
            <Link href="/transactions" className="hover:text-neutral-200">
              Transactions
            </Link>
            <Link href="/health" className="hover:text-neutral-200">
              Health
            </Link>
          </nav>
        </div>
        <SignOutButton />
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-6 sm:px-6">
        {!dbReady && (
          <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 p-4 text-sm text-amber-200">
            Database tables not found — run the Phase 1 migration
            (<code className="font-mono">npm run db:migrate</code>) and reload.
          </div>
        )}

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <p className="text-xs uppercase tracking-wider text-neutral-500">Net worth</p>
          <p className="mt-1 text-4xl font-semibold tabular-nums">{usd.format(totals.netWorth)}</p>
          <p className="mt-1 text-xs text-neutral-400">
            {usd.format(totals.totalAssets)} assets · {usd.format(totals.totalLiabilities)}{" "}
            liabilities · goal $100,000 by May 2027
          </p>

          <div className="mt-5">
            <NetWorthChart
              points={nwPoints}
              goalValue={GOAL_VALUE}
              goalDate={GOAL_DATE}
              projection={projection}
            />
          </div>

          <div className="mt-5 grid gap-6 sm:grid-cols-2">
            <AccountGroup title="Assets" accounts={assets} />
            <AccountGroup title="Liabilities" accounts={liabilities} />
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">Income by month · goal $10k</h2>
            <MonthlyBars data={incomeBars} target={10000} valueLabel="Income" />
          </section>
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">Net worth change by month</h2>
            {nwChangeBars.length ? (
              <MonthlyBars data={nwChangeBars} target={null} valueLabel="Change" />
            ) : (
              <p className="text-xs text-neutral-500">
                Needs two months of snapshots — historical import fills this instantly.
              </p>
            )}
          </section>
        </div>

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
            <p className="text-xs uppercase tracking-wider text-neutral-500">Income this month</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">
              {usd.format(incomeMTD)}
              <span className="text-sm font-normal text-neutral-500"> / $10,000</span>
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-800">
              <div
                className="h-full rounded-full bg-emerald-500"
                style={{ width: `${Math.min(100, (incomeMTD / 10000) * 100)}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {Math.min(100, Math.round((incomeMTD / 10000) * 100))}% of the monthly goal
            </p>
          </div>
          <MetricCard
            label="Expenses this month"
            value={usd.format(expensesMTD)}
            sub="budgeted categories"
          />
          <MetricCard
            label="Net worth change"
            value={nwChangeMTD == null ? "—" : usd.format(nwChangeMTD)}
            sub={nwChangeMTD == null ? "needs 2+ daily snapshots" : "this month"}
          />
        </section>

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">Connected banks</h2>
            <div className="flex items-center gap-2">
              {(plaidItems?.length ?? 0) > 0 && <SyncButton />}
              <PlaidLinkButton />
            </div>
          </div>
          {plaidItems?.length ? (
            <ul className="space-y-1.5">
              {plaidItems.map((p) => (
                <li key={p.id} className="flex items-baseline gap-2 text-sm">
                  <span>{p.institution_name ?? "Bank"}</span>
                  <span className="ml-auto text-xs text-neutral-500">
                    {p.last_synced
                      ? `synced ${new Date(p.last_synced).toLocaleString()}`
                      : "never synced"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-neutral-500">
              Link Amex, Chase, Barclays, SoFi, and Vanguard — balances land in net worth and
              transactions feed the budgets below.
            </p>
          )}
        </section>

        {receivableSections.map((r) => (
          <section key={r.name} className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="text-sm font-medium">{r.name}</h2>
              <span className="text-lg font-semibold tabular-nums">{usd.format(r.value)}</span>
            </div>
            {r.meta.pending_clear && (
              <div className="mb-3">
                <ReceivableNotice
                  amount={r.meta.pending_clear.amount}
                  label={r.meta.pending_clear.label}
                  date={r.meta.pending_clear.date}
                  owed={r.value}
                  account={r.name}
                />
              </div>
            )}
            {r.items.length ? (
              <ul className="space-y-1.5">
                {r.items.map((t) => (
                  <li key={t.id} className="flex items-baseline gap-2 text-sm">
                    <span className="w-20 shrink-0 text-xs text-neutral-500">{t.date}</span>
                    <span className="truncate">{t.merchant ?? t.name ?? "Unknown"}</span>
                    <span className="ml-auto shrink-0 tabular-nums text-neutral-300">
                      {usd.format(Number(t.amount))}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-500">
                Mark fronted charges in the review flow to itemize them here.
              </p>
            )}
          </section>
        ))}

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">Budgets · this month</h2>
            <Link
              href="/transactions"
              className="text-xs text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline"
            >
              {unreviewedCount
                ? `Review ${unreviewedCount} transaction${unreviewedCount === 1 ? "" : "s"} →`
                : "All transactions →"}
            </Link>
          </div>
          <div className="space-y-3">
            {(budgets ?? [])
              .filter((b) => b.behavior === "fixed" || b.behavior === "expense")
              .map((b) => {
                const limit = b.monthly_limit == null ? null : Number(b.monthly_limit);
                if (b.behavior === "fixed") {
                  return (
                    <div key={b.category} className="flex items-baseline justify-between text-sm">
                      <span>{b.category}</span>
                      <span className="text-neutral-400">
                        {usd.format(limit ?? 0)}/mo{" "}
                        <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-neutral-400">
                          fixed
                        </span>
                      </span>
                    </div>
                  );
                }
                const spent = spendByCategory.get(b.category) ?? 0;
                if (limit == null) {
                  // Tracked category without a limit — always show the running total
                  return (
                    <div key={b.category} className="flex items-baseline justify-between text-sm">
                      <span>{b.category}</span>
                      <span className={spent > 0 ? "text-neutral-300" : "text-neutral-600"}>
                        {usd.format(spent)}
                      </span>
                    </div>
                  );
                }
                const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
                const over = spent > limit;
                return (
                  <div key={b.category}>
                    <div className="mb-1 flex items-baseline justify-between text-sm">
                      <span>{b.category}</span>
                      <span className={over ? "text-red-400" : "text-neutral-400"}>
                        {usd.format(spent)} / {usd.format(limit)}
                        {over && " — over"}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-neutral-800">
                      <div
                        className={`h-full rounded-full ${over ? "bg-red-400" : "bg-neutral-200"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            {uncategorizedSpend > 0 && (
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-neutral-400">
                  Uncategorized{" "}
                  <Link
                    href="/transactions"
                    className="text-xs underline underline-offset-2 hover:text-neutral-200"
                  >
                    review →
                  </Link>
                </span>
                <span className="text-neutral-400">{usd.format(uncategorizedSpend)}</span>
              </div>
            )}
            <div className="mt-1 flex items-baseline justify-between border-t border-neutral-800 pt-2 text-sm font-medium">
              <span>Total spent this month</span>
              <span className="tabular-nums">
                {usd.format(expensesMTD)}
                {uncategorizedSpend > 0 && (
                  <span className="text-xs font-normal text-neutral-500">
                    {" "}
                    + {usd.format(uncategorizedSpend)} uncategorized
                  </span>
                )}
              </span>
            </div>
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">
              Open tasks{" "}
              <span className="text-neutral-500">({tasks?.length ?? 0})</span>
            </h2>
            {tasks?.length ? (
              <ul className="space-y-2">
                {tasks.map((t) => (
                  <li key={t.id} className="flex items-baseline gap-2 text-sm">
                    <PriorityDot priority={t.priority} />
                    <span>{t.title}</span>
                    {t.deadline && (
                      <span className="ml-auto shrink-0 text-xs text-neutral-500">
                        {new Date(t.deadline).toLocaleDateString()}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-500">
                Nothing yet — say &ldquo;add a task…&rdquo; in the chat.
              </p>
            )}
          </section>

          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">
              Feature ideas{" "}
              <span className="text-neutral-500">({features?.length ?? 0})</span>
            </h2>
            {features?.length ? (
              <ul className="space-y-2">
                {features.map((f) => (
                  <li key={f.id} className="flex items-baseline gap-2 text-sm">
                    <PriorityDot priority={f.priority} />
                    <span>{f.title}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-500">
                Say &ldquo;add a feature idea…&rdquo; to build the backlog.
              </p>
            )}
          </section>
        </div>

        <ChatPanel initialMessages={chatMessages} />
      </main>
    </div>
  );
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
      <p className="text-xs uppercase tracking-wider text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-neutral-500">{sub}</p>
    </div>
  );
}

function AccountRow({ a, indent }: { a: Account; indent?: boolean }) {
  return (
    <li className={`flex items-baseline gap-2 text-sm ${indent ? "pl-4" : ""}`}>
      <span className={`truncate ${indent ? "text-neutral-400" : ""}`}>
        {indent ? a.name.replace(/^Flipping:\s*/, "") : a.name}
      </span>
      {isStale(a) && (
        <span
          title={`Not updated since ${new Date(a.last_updated).toLocaleDateString()}`}
          className="shrink-0 rounded bg-amber-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-400"
        >
          stale
        </span>
      )}
      <span className="ml-auto shrink-0 tabular-nums text-neutral-300">
        {usd.format(Number(a.current_value))}
      </span>
    </li>
  );
}

function AccountGroup({ title, accounts }: { title: string; accounts: Account[] }) {
  const flipping = accounts.filter((a) => a.name.startsWith("Flipping:"));
  const rest = accounts.filter((a) => !a.name.startsWith("Flipping:"));
  const flippingTotal = flipping.reduce((s, a) => s + Number(a.current_value), 0);

  return (
    <div>
      <h3 className="mb-2 text-xs uppercase tracking-wider text-neutral-500">{title}</h3>
      {accounts.length === 0 && <p className="text-xs text-neutral-600">None</p>}
      <ul className="space-y-1.5">
        {rest.map((a) => (
          <AccountRow key={a.id} a={a} />
        ))}
        {flipping.length > 0 && (
          <li className="text-sm">
            <details>
              <summary className="flex cursor-pointer list-none items-baseline gap-2 [&::-webkit-details-marker]:hidden">
                <span className="truncate">
                  Flipping inventory{" "}
                  <span className="text-xs text-neutral-500">
                    ({flipping.length}) ▾
                  </span>
                </span>
                <span className="ml-auto shrink-0 tabular-nums text-neutral-300">
                  {usd.format(flippingTotal)}
                </span>
              </summary>
              <ul className="mt-1.5 space-y-1.5">
                {flipping.map((a) => (
                  <AccountRow key={a.id} a={a} indent />
                ))}
              </ul>
            </details>
          </li>
        )}
      </ul>
    </div>
  );
}

function PriorityDot({ priority }: { priority: string }) {
  const color =
    priority === "high"
      ? "bg-red-400"
      : priority === "low"
        ? "bg-neutral-600"
        : "bg-amber-400";
  return <span className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${color}`} />;
}
