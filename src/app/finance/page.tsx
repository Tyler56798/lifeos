import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { PlaidLinkButton, SyncButton } from "@/components/plaid-link-button";
import { PlaidItemActions } from "@/components/plaid-item-actions";
import { ReceivableNotice } from "@/components/receivable-notice";
import { NetWorthChart, MonthlyBars } from "@/components/charts";
import { FinanceTiles, type Line } from "@/components/finance-tiles";
import { IouCard } from "@/components/iou-card";
import { IOU_PARTIES, iouTotals, loadIouItems, type IouParty } from "@/lib/iou";
import { loadPendingRefunds } from "@/lib/refunds";
import { RefundsCard } from "@/components/refunds-card";
import { netWorthTotals, isStale, usd, prevMonthEnd, monthBounds, type Account } from "@/lib/finance";

const monthEndOf = (day: string) => monthBounds(day).end;

export const dynamic = "force-dynamic";

function todayET(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

export default async function FinancePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = todayET();
  const monthStart = today.slice(0, 7) + "-01";
  const lastMonthEnd = prevMonthEnd(today); // "NW change" baseline day
  const [
    { data: accounts },
    ,
    { data: features },
    { data: chat },
    { data: budgets },
    { data: monthTx },
    { data: monthIncome },
    { data: monthSnaps },
    { data: plaidItems },
    { count: unreviewedCount },
    iouItems,
    pendingRefunds,
  ] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, display_name, hidden, type, source, current_value, metadata, is_stale_after_days, last_updated")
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
      .select("id, date, name, merchant, amount, budget_category, refund_status")
      .gte("date", monthStart)
      .order("date", { ascending: false }),
    supabase.from("income_events").select("amount, date, source"),
    supabase
      .from("net_worth_snapshots")
      .select("net_worth, as_of, captured_at")
      .order("as_of"),
    supabase
      .from("plaid_items")
      .select("id, institution_name, last_synced, last_error")
      .order("institution_name"),
    supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("reviewed", false),
    loadIouItems(supabase, user.id),
    loadPendingRefunds(supabase, user.id),
  ]);
  const refundsTotal = pendingRefunds.reduce((s, r) => s + r.amount, 0);

  const allIncome = monthIncome ?? [];
  const allSnaps = monthSnaps ?? [];
  const incomeRows = allIncome.filter((r) => r.date >= monthStart);
  const incomeMTD = incomeRows.reduce((s, r) => s + Number(r.amount), 0);
  const incomeDetail = {
    rows: incomeRows
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((r): Line => ({ date: String(r.date), label: String(r.source ?? "income"), amount: Number(r.amount) })),
  };

  // Expenses (2026-09-04 model): every charge in an expense category counts in
  // full — including charges fronted for parents/friends ("... owe me",
  // behavior iou_charge). Their repayments ("... payback", iou_payback) come
  // back OFF this month's expenses when they arrive. Transfers, passthroughs,
  // business, refunds (excluded) and income never count.
  const behaviorOf = new Map((budgets ?? []).map((b) => [b.category, b.behavior as string]));
  const spendByCategory = new Map<string, number>();
  const itemsByCategory = new Map<string, Line[]>();
  const paybackLines: Line[] = [];
  const uncategorizedLines: Line[] = [];
  const refundLines: Line[] = [];
  let variableSpend = 0;
  let paybacks = 0;
  let uncategorizedSpend = 0;
  for (const t of monthTx ?? []) {
    const amt = Number(t.amount);
    const line: Line = { date: String(t.date), label: t.merchant ?? t.name ?? "Unknown", amount: amt };
    const behavior = t.budget_category ? behaviorOf.get(t.budget_category) : undefined;
    const counts = t.budget_category && (behavior === "expense" || behavior === "iou_charge");
    if (amt > 0) {
      // A charge awaiting refund STAYS an expense (owner model); it is also
      // held in the "Refunds pending" asset until the credit posts, when the
      // charge + credit net to zero in "Refund".
      if (t.refund_status === "pending") refundLines.push(line);
      if (counts) {
        spendByCategory.set(t.budget_category!, (spendByCategory.get(t.budget_category!) ?? 0) + amt);
        itemsByCategory.set(t.budget_category!, [...(itemsByCategory.get(t.budget_category!) ?? []), line]);
        variableSpend += amt;
      } else if (!t.budget_category) {
        uncategorizedSpend += amt;
        uncategorizedLines.push(line);
      }
    } else if (amt < 0 && behavior === "iou_payback") {
      paybacks += -amt;
      paybackLines.push(line);
    } else if (amt < 0 && counts) {
      // A credit in a spending category (refund landed, store return) reduces it.
      spendByCategory.set(t.budget_category!, (spendByCategory.get(t.budget_category!) ?? 0) + amt);
      itemsByCategory.set(t.budget_category!, [...(itemsByCategory.get(t.budget_category!) ?? []), line]);
      variableSpend += amt;
    }
  }
  // Fixed budgets (rent) count as their flat monthly amount, never from
  // transactions — the owner fronts the full check and is repaid.
  const fixedBudgets = (budgets ?? []).filter((b) => b.behavior === "fixed");
  const fixedSpend = fixedBudgets.reduce((s, b) => s + Number(b.monthly_limit ?? 0), 0);
  // Uncategorized charges COUNT until reviewed (owner 2026-09-04: "I don't
  // want to open the app thinking my expenses are $1,280 when I have $800 of
  // uncategorized charges"). Reviewing one moves it to its category, or out
  // of expenses if it turns out to be a transfer/refund.
  const expensesMTD = variableSpend + fixedSpend + uncategorizedSpend - paybacks;
  const expenseDetail = {
    categories: [
      ...[...spendByCategory.entries()].map(([name, amount]) => ({
        name,
        amount,
        items: itemsByCategory.get(name) ?? [],
      })),
      ...(uncategorizedSpend > 0
        ? [{ name: "Uncategorized (not reviewed yet)", amount: uncategorizedSpend, items: uncategorizedLines }]
        : []),
    ].sort((a, b) => b.amount - a.amount),
    fixed: fixedBudgets.map((b) => ({ name: b.category, amount: Number(b.monthly_limit ?? 0) })),
    paybacks: paybackLines,
    refunds: refundLines,
    uncategorizedCount: uncategorizedLines.length,
  };

  // ---- Chart datasets ----
  // One point per as_of day (the ET day each snapshot closes) for the math;
  // the trend chart shows MONTH-END closes only, plus today's live value
  // (owner 2026-09-04: "end of the month only, no random little data points").
  const byDay = new Map<string, number>();
  for (const s of allSnaps) byDay.set(String(s.as_of), Number(s.net_worth));
  const dayKeys = [...byDay.keys()].sort();
  const monthEndDay = new Map<string, string>();
  for (const d of dayKeys) monthEndDay.set(d.slice(0, 7), d); // last snapshot day of each month
  const nwMonthPoints = [...monthEndDay.entries()]
    .filter(([m, d]) => m < today.slice(0, 7) && d === monthEndOf(d))
    .map(([, d]) => ({ t: new Date(d + "T12:00:00-04:00").getTime(), netWorth: byDay.get(d)! }));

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

  // Receivables (parents, friends): derived from unsettled transactions
  // (lib/iou), cleared by hand from the IOU cards.
  const iouByParty = iouTotals(iouItems);
  const receivableCards = (Object.keys(IOU_PARTIES) as IouParty[]).map((party) => ({
    party,
    title: IOU_PARTIES[party].account,
    repayCategory: IOU_PARTIES[party].repayCategory,
    total: iouByParty[party],
    items: iouItems.filter((i) => i.party === party),
  }));

  // Payable (roommate): still the stored-balance model with a detected
  // settlement banner (income splits are rare).
  type PayMeta = {
    applied?: string[];
    pending_clear?: { tx_id: string; amount: number; date: string; label: string };
  };
  const buildPayableSection = async (name: string) => {
    const account = (accounts ?? []).find((a) => a.name === name);
    if (!account) return null;
    const meta = (account.metadata ?? {}) as PayMeta;
    if (Number(account.current_value) <= 0 && !meta.pending_clear) return null;
    const appliedIds = meta.applied ?? [];
    const { data: items } = appliedIds.length
      ? await supabase
          .from("transactions")
          .select("id, date, merchant, name, amount, my_share")
          .in("plaid_transaction_id", appliedIds)
          .order("date", { ascending: false })
      : { data: [] };
    return {
      name,
      value: Number(account.current_value),
      meta,
      items: (items ?? []).map((t) => ({
        ...t,
        owed: Math.abs(Number(t.amount)) - Math.abs(Number(t.my_share ?? 0)),
      })),
    };
  };
  const payableSections = (await Promise.all(["I owe roommate"].map(buildPayableSection))).filter(
    (s) => s !== null
  );

  const accountList = (accounts ?? []) as Account[];
  const totals = netWorthTotals(accountList);
  const nwPoints = [
    ...nwMonthPoints,
    { t: new Date(today + "T12:00:00-04:00").getTime(), netWorth: totals.netWorth, live: true },
  ];

  // NW change = live net worth vs the previous month's last snapshot day
  // (owner definition 2026-09-04: months cut at their last day). The panel
  // attributes it per account from that night's account_snapshots.
  const baselineSnap = allSnaps.find((s) => String(s.as_of) === lastMonthEnd) ?? null;
  const nwChange = baselineSnap ? totals.netWorth - Number(baselineSnap.net_worth) : null;
  const nwRows: { name: string; from: number; to: number; delta: number }[] = [];
  if (baselineSnap) {
    const capturedAt = new Date(String(baselineSnap.captured_at));
    const { data: baseRows } = await supabase
      .from("account_snapshots")
      .select("account_id, value, captured_at")
      .gte("captured_at", new Date(capturedAt.getTime() - 36 * 3600 * 1000).toISOString())
      .lte("captured_at", new Date(capturedAt.getTime() + 60 * 1000).toISOString())
      .order("captured_at", { ascending: false });
    const baseByAccount = new Map<string, number>();
    for (const r of baseRows ?? []) {
      if (!baseByAccount.has(r.account_id)) baseByAccount.set(r.account_id, Number(r.value));
    }
    for (const a of accountList) {
      const from = baseByAccount.get(a.id) ?? 0;
      const to = Number(a.current_value);
      const sign = a.type === "liability" ? -1 : 1;
      const delta = sign * (to - from);
      if (Math.abs(delta) >= 1) nwRows.push({ name: a.display_name ?? a.name, from, to, delta });
    }
    nwRows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }
  const nwDetail = {
    since: baselineSnap
      ? new Date(lastMonthEnd + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : null,
    baseline: baselineSnap ? Number(baselineSnap.net_worth) : null,
    current: totals.netWorth,
    rows: nwRows,
  };
  const assets = accountList.filter((a) => a.type === "asset" && !a.hidden);
  const liabilities = accountList.filter((a) => a.type === "liability" && !a.hidden);
  const chatMessages = (chat ?? []).reverse() as {
    id: string;
    role: "user" | "assistant";
    content: string;
  }[];
  const dbReady = accounts !== null;
  const shell = await getShellData(supabase);

  return (
    <AppShell active="finance" chatMessages={chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl">
        <h1 className="flex items-center gap-2 text-4xl font-medium tracking-tight" style={{ color: INK }}>
          Finance{" "}
          <span
            className="inline-block -translate-y-1 rounded-full border px-2 text-xl"
            style={{ borderColor: ACCENT, color: ACCENT }}
          >
            +
          </span>
        </h1>
        <p className="mt-2 text-xs font-semibold" style={{ color: INK }}>
          Net worth, budgets, and progress toward $100k
        </p>

        {!dbReady && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
            Database tables not found — run the migration and reload.
          </div>
        )}

        <section
          className="mt-5 overflow-hidden rounded-2xl p-6 text-white sm:p-8"
          style={{
            background:
              "radial-gradient(120% 160% at 85% 110%, #c14b1b 0%, #7a2e12 32%, #3a150a 62%, #1c0d08 100%)",
          }}
        >
          <div className="grid gap-6 sm:grid-cols-[240px_1fr]">
            <div className="flex flex-col items-center justify-center text-center">
              <p className="text-[11px] font-semibold tracking-[0.2em]">✚ LIFEOS FINANCE</p>
              <p className="mt-4 text-5xl font-semibold tabular-nums">{usd.format(totals.netWorth)}</p>
              <p className="mt-2 text-[11px] font-semibold tracking-[0.2em] text-white/80">NET WORTH</p>
              <p className="mt-2 text-xs text-white/70">
                <span>{usd.format(totals.totalAssets)}</span> assets ·{" "}
                <span>{usd.format(totals.totalLiabilities)}</span> liabilities
              </p>
              {projection && (
                <p
                  className="mt-2 text-sm font-medium"
                  style={{ color: projection.onTrack ? "#46c08a" : "#f0b06a" }}
                >
                  $100k projected <span>{projection.date}</span>
                </p>
              )}
            </div>
            <FinanceTiles
              incomeMTD={incomeMTD}
              expensesMTD={expensesMTD}
              nwChange={nwChange}
              income={incomeDetail}
              expenses={expenseDetail}
              nw={nwDetail}
            />
          </div>
        </section>

        <FinCategory name="Net Worth Trend">
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
            <div><NetWorthChart
              points={nwPoints}
              goalValue={GOAL_VALUE}
              goalDate={GOAL_DATE}
              projection={projection}
            /></div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
              <p className="mb-3 text-sm font-semibold" style={{ color: INK }}>
                Income by month · goal <span>$10k</span>
              </p>
              <div><MonthlyBars data={incomeBars} target={10000} valueLabel="Income" /></div>
            </div>
            <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
              <p className="mb-3 text-sm font-semibold" style={{ color: INK }}>
                Net worth change by month
              </p>
              {nwChangeBars.length ? (
                <div><MonthlyBars data={nwChangeBars} target={null} valueLabel="Change" /></div>
              ) : (
                <p className="text-xs" style={{ color: SUB }}>
                  Needs two months of snapshots.
                </p>
              )}
            </div>
          </div>
        </FinCategory>

        <FinCategory name="Accounts">
          <div
            className="grid gap-6 rounded-xl p-5 sm:grid-cols-2"
            style={{ border: `1px solid ${HAIRLINE}` }}
          >
            <AccountGroup title="Assets" accounts={assets} />
            <AccountGroup title="Liabilities" accounts={liabilities} />
          </div>
        </FinCategory>

        <FinCategory name="IOUs">
          <p className="mb-3 text-xs" style={{ color: SUB }}>
            Charges you fronted count as your expenses when they happen. When the money comes back,
            file the inflow as &ldquo;… payback&rdquo; (it comes off that month&apos;s expenses) and tap
            Paid here.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {receivableCards.map((c) => (
              <IouCard
                key={c.party}
                party={c.party}
                title={c.title}
                total={c.total}
                items={c.items}
                repayCategory={c.repayCategory}
              />
            ))}
            <RefundsCard items={pendingRefunds} total={refundsTotal} />
            {payableSections.map((r) => (
              <div key={r.name} className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
                <div className="mb-3 flex items-baseline justify-between">
                  <p className="text-sm font-semibold" style={{ color: INK }}>
                    {r.name}
                  </p>
                  <span className="text-lg font-semibold tabular-nums" style={{ color: "#c14444" }}>
                    {r.value > 0 ? "−" : ""}
                    {usd.format(r.value)}
                  </span>
                </div>
                {r.meta.pending_clear && (
                  <div className="mb-3">
                    <ReceivableNotice
                      amount={r.meta.pending_clear.amount}
                      label={r.meta.pending_clear.label}
                      date={r.meta.pending_clear.date}
                      owed={r.value}
                      account={r.name}
                      direction="out"
                    />
                  </div>
                )}
                {r.items.length ? (
                  <ul className="space-y-1.5">
                    {r.items.map((t) => (
                      <li key={t.id} className="flex items-baseline gap-2 text-sm">
                        <span className="w-20 shrink-0 text-xs" style={{ color: SUB }}>
                          {t.date}
                        </span>
                        <span className="truncate" style={{ color: INK }}>
                          {t.merchant ?? t.name ?? "Unknown"}
                        </span>
                        <span className="ml-auto shrink-0 tabular-nums" style={{ color: "#3c4043" }}>
                          {usd.format(t.owed)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs" style={{ color: SUB }}>
                    Split a shared income inflow in the reviewer to itemize it here.
                  </p>
                )}
              </div>
            ))}
          </div>
        </FinCategory>

        <FinCategory
          name="Connected Banks"
          action={
            <div className="flex items-center gap-2">
              {(plaidItems?.length ?? 0) > 0 && <SyncButton />}
              <PlaidLinkButton />
            </div>
          }
        >
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
            {plaidItems?.length ? (
              <ul className="space-y-1.5">
                {plaidItems.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                    <span style={{ color: INK }}>{p.institution_name ?? "Bank"}</span>
                    <span className="text-xs" style={{ color: p.last_error ? "#d64848" : SUB }}>
                      {p.last_synced ? `synced ${new Date(p.last_synced).toLocaleString()}` : "never synced"}
                    </span>
                    <span className="ml-auto">
                      <PlaidItemActions
                        id={p.id}
                        name={p.institution_name ?? "Bank"}
                        error={p.last_error ?? null}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: SUB }}>
                Link your institutions — balances land in net worth, transactions feed budgets.
              </p>
            )}
          </div>
        </FinCategory>

        <FinCategory
          name="Budgets"
          action={
            <Link
              href="/transactions"
              className="rounded-lg px-3.5 py-2 text-xs font-semibold text-white"
              style={{ background: ACCENT }}
            >
              {unreviewedCount ? `Review ${unreviewedCount} →` : "All transactions →"}
            </Link>
          }
        >
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
            <div className="space-y-3">
              {(budgets ?? [])
                .filter(
                  (b) =>
                    b.behavior === "fixed" ||
                    b.behavior === "expense" ||
                    (b.behavior === "iou_charge" && (spendByCategory.get(b.category) ?? 0) > 0)
                )
                .map((b) => {
                  const limit = b.monthly_limit == null ? null : Number(b.monthly_limit);
                  if (b.behavior === "fixed") {
                    return (
                      <div key={b.category} className="flex items-baseline justify-between text-sm">
                        <span style={{ color: INK }}>{b.category}</span>
                        <span style={{ color: SUB }}>
                          <span>{usd.format(limit ?? 0)}</span>/mo{" "}
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide"
                            style={{ background: "#f1f2f3", color: SUB }}
                          >
                            fixed
                          </span>
                        </span>
                      </div>
                    );
                  }
                  const spent = spendByCategory.get(b.category) ?? 0;
                  if (limit == null) {
                    return (
                      <div key={b.category} className="flex items-baseline justify-between text-sm">
                        <span style={{ color: INK }}>{b.category}</span>
                        <span style={{ color: spent > 0 ? "#3c4043" : "#b9bec3" }}>{usd.format(spent)}</span>
                      </div>
                    );
                  }
                  const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
                  const over = spent > limit;
                  return (
                    <div key={b.category}>
                      <div className="mb-1 flex items-baseline justify-between text-sm">
                        <span style={{ color: INK }}>{b.category}</span>
                        <span style={{ color: over ? "#d64848" : SUB }}>
                          <span>{usd.format(spent)}</span> /{" "}
                          <span>{usd.format(limit)}</span>
                          {over && " — over"}
                        </span>
                      </div>
                      <div
                        className="h-1.5 overflow-hidden rounded-full"
                        style={{ background: "#eceeef" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, background: over ? "#d64848" : "#3aa3bd" }}
                        />
                      </div>
                    </div>
                  );
                })}
              {uncategorizedSpend > 0 && (
                <div className="flex items-baseline justify-between text-sm">
                  <span style={{ color: SUB }}>
                    Uncategorized{" "}
                    <Link
                      href="/transactions"
                      className="text-xs underline underline-offset-2"
                      style={{ color: ACCENT }}
                    >
                      review →
                    </Link>
                  </span>
                  <span style={{ color: SUB }}>{usd.format(uncategorizedSpend)}</span>
                </div>
              )}
              {paybacks > 0 && (
                <div className="flex items-baseline justify-between text-sm">
                  <span style={{ color: SUB }}>Paid back to you (parents / friends)</span>
                  <span style={{ color: "#189a5c" }}>−{usd.format(paybacks)}</span>
                </div>
              )}
              <div
                className="mt-1 flex items-baseline justify-between pt-2 text-sm font-semibold"
                style={{ borderTop: `1px solid ${HAIRLINE}`, color: INK }}
              >
                <span>Total spent this month</span>
                <span className="tabular-nums">
                  <span>{usd.format(expensesMTD)}</span>
                  {uncategorizedSpend > 0 && (
                    <span className="text-xs font-normal" style={{ color: SUB }}>
                      {" "}
                      incl. <span>{usd.format(uncategorizedSpend)}</span> uncategorized
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>
        </FinCategory>
      </div>
    </AppShell>
  );
}

const INK = "#17181a";
const SUB = "#6b7075";
const HAIRLINE = "#e9e9e9";
const ACCENT = "#ee5f33";

function FinCategory({
  name,
  action,
  children,
}: {
  name: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className="flex items-end justify-between pb-2 pt-8">
        <h2 className="text-lg">
          <span style={{ color: "#9aa0a6" }}>Category: </span>
          <span className="font-semibold" style={{ color: INK }}>
            {name}
          </span>
        </h2>
        {action && <div>{action}</div>}
      </div>
      {children}
    </section>
  );
}

function AccountRow({ a, indent }: { a: Account; indent?: boolean }) {
  const label = a.display_name ?? a.name;
  // Earmark accounts show where they are in the cycle: money waiting to be
  // pulled, or when the matching withdrawal (rent check) actually cleared.
  const meta = (a.metadata ?? {}) as {
    auto_clear?: unknown;
    cleared_at?: string;
    cleared_history?: { cleared_at: string }[];
  };
  const lastCleared =
    meta.cleared_at ?? meta.cleared_history?.[meta.cleared_history.length - 1]?.cleared_at;
  const earmarkBadge = !meta.auto_clear
    ? null
    : Number(a.current_value) > 0
      ? "waiting to be pulled"
      : lastCleared && Date.now() - new Date(lastCleared).getTime() < 45 * 86400000
        ? `pulled ${new Date(lastCleared).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
        : null;
  return (
    <li className={`flex items-baseline gap-2 text-sm ${indent ? "pl-4" : ""}`}>
      <span className="min-w-0 flex-1 truncate" style={{ color: indent ? SUB : INK }}>
        {indent ? label.replace(/^Flipping:\s*/, "") : label}
      </span>
      {earmarkBadge && (
        <span
          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide"
          style={{ background: "#eef3f5", color: "#3a7d91" }}
        >
          {earmarkBadge}
        </span>
      )}
      {isStale(a) && (
        <span
          title={`Not updated since ${new Date(a.last_updated).toLocaleDateString()}`}
          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide"
          style={{ background: "#fdf3e8", color: "#b8763a" }}
        >
          stale
        </span>
      )}
      <span className="ml-auto shrink-0 text-right tabular-nums" style={{ color: "#3c4043" }}>
        {usd.format(Number(a.current_value))}
      </span>
    </li>
  );
}

function AccountGroup({ title, accounts }: { title: string; accounts: Account[] }) {
  // Sold items are zeroed (not deleted) so history stays; hide them here.
  const flipping = accounts.filter((a) => a.name.startsWith("Flipping:") && Number(a.current_value) > 0);
  const rest = accounts.filter((a) => !a.name.startsWith("Flipping:"));
  const flippingTotal = flipping.reduce((s, a) => s + Number(a.current_value), 0);

  return (
    // min-w-0 so long account names truncate INSIDE the card instead of
    // pushing the value column past the rounded border
    <div className="min-w-0">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: SUB }}>
        {title}
      </h3>
      {accounts.length === 0 && (
        <p className="text-xs" style={{ color: "#b9bec3" }}>
          None
        </p>
      )}
      <ul className="space-y-1.5">
        {rest.map((a) => (
          <AccountRow key={a.id} a={a} />
        ))}
        {flipping.length > 0 && (
          <li className="text-sm">
            <details>
              <summary className="flex cursor-pointer list-none items-baseline gap-2 [&::-webkit-details-marker]:hidden">
                <span className="truncate" style={{ color: INK }}>
                  Flipping inventory{" "}
                  <span className="text-xs" style={{ color: ACCENT }}>
                    ({flipping.length}) ▾
                  </span>
                </span>
                <span className="ml-auto shrink-0 tabular-nums" style={{ color: "#3c4043" }}>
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

