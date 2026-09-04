import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { sortOpenTasks } from "@/lib/tasks";
import { getShellData } from "@/lib/shell-data";
import { netWorthTotals, usd } from "@/lib/finance";

export const dynamic = "force-dynamic";

const INK = "#17181a";
const SUB = "#6b7075";
const HAIRLINE = "#e9e9e9";
const ACCENT = "#ee5f33";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: tasks }, { data: features }, { data: accounts }, { data: lastOura }, { data: commitments }, shell] =
    await Promise.all([
      // Every open task (2026-09-04: a .limit(10) here hid older tasks and the
      // header count was the truncated length). Sorted by priority, then
      // soonest deadline, then age — never by "most recently created".
      supabase
        .from("tasks")
        .select("id, title, reason, priority, status, deadline, created_at")
        .neq("status", "done")
        .order("created_at", { ascending: true })
        .then((res) => ({ ...res, data: res.data ? sortOpenTasks(res.data) : res.data })),
      supabase
        .from("feature_requests")
        .select("id, title, priority")
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(10),
      supabase.from("accounts").select("type, current_value"),
      supabase
        .from("oura_daily")
        .select("readiness, date")
        .order("date", { ascending: false })
        .limit(1),
      supabase.from("task_commitments").select("status, committed_for"),
      getShellData(supabase),
    ]);

  const totals = netWorthTotals(accounts ?? []);
  // Kept-commitment rate: kept vs missed promises. An active commitment whose
  // time already passed counts as missed even before the cron marks it.
  const nowIso = new Date().toISOString();
  const kept = (commitments ?? []).filter((c) => c.status === "kept").length;
  const missed = (commitments ?? []).filter(
    (c) => c.status === "missed" || (c.status === "active" && c.committed_for < nowIso)
  ).length;
  const keptRate = kept + missed > 0 ? Math.round((kept / (kept + missed)) * 100) : null;
  const readiness = lastOura?.[0]?.readiness ?? null;
  const hour = Number(
    new Date().toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })
  );
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <AppShell active="home" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl">
        <h1 className="text-4xl font-medium tracking-tight" style={{ color: INK }}>
          {greeting}, Tyler
        </h1>
        <p className="mt-2 text-xs font-semibold" style={{ color: INK }}>
          Say it and it&apos;s logged — money, food, weight, tasks, anything.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Link
            href="/finance"
            className="rounded-2xl p-5 text-white"
            style={{
              background:
                "radial-gradient(120% 160% at 85% 110%, #c14b1b 0%, #7a2e12 32%, #3a150a 62%, #1c0d08 100%)",
            }}
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70">
              Net worth
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{usd.format(totals.netWorth)}</p>
            <p className="mt-1 text-xs text-white/60">Finance →</p>
          </Link>
          <Link
            href="/health"
            className="rounded-2xl p-5"
            style={{ border: `1px solid ${HAIRLINE}` }}
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ color: SUB }}>
              Readiness
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums" style={{ color: INK }}>
              {readiness ?? "—"}
              {readiness != null && <span className="text-base font-normal" style={{ color: SUB }}> /100</span>}
            </p>
            <p className="mt-1 text-xs" style={{ color: ACCENT }}>
              Health Data →
            </p>
          </Link>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
            <h2 className="mb-3 flex items-baseline text-sm font-semibold" style={{ color: INK }}>
              Open tasks <span className="ml-1" style={{ color: SUB }}>({tasks?.length ?? 0})</span>
              {keptRate != null && (
                <span
                  className="ml-auto text-xs font-medium"
                  style={{ color: keptRate >= 80 ? "#189a5c" : keptRate >= 50 ? "#c9a24b" : "#d64848" }}
                  title={`${kept} kept / ${missed} missed`}
                >
                  {keptRate}% commitments kept
                </span>
              )}
            </h2>
            {tasks?.length ? (
              <ul className="space-y-2">
                {tasks.map((t) => (
                  <li key={t.id} className="flex items-baseline gap-2 text-sm">
                    <span
                      className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background:
                          t.priority === "high" ? "#d64848" : t.priority === "low" ? "#c5c9cd" : "#c9a24b",
                      }}
                    />
                    <span style={{ color: INK }}>{t.title}</span>
                    {t.deadline && (
                      <span
                        className="ml-auto shrink-0 text-xs"
                        style={{ color: t.status === "committed" ? ACCENT : SUB }}
                        title={t.status === "committed" ? "Committed — nags until done or rescheduled" : undefined}
                      >
                        {t.status === "committed" && "⚑ "}
                        {new Date(t.deadline).toLocaleDateString()}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: SUB }}>
                Nothing open — say &ldquo;add a task…&rdquo; in chat.
              </p>
            )}
          </section>

          <section className="rounded-xl p-5" style={{ border: `1px solid ${HAIRLINE}` }}>
            <h2 className="mb-3 text-sm font-semibold" style={{ color: INK }}>
              Feature ideas <span style={{ color: SUB }}>({features?.length ?? 0})</span>
            </h2>
            {features?.length ? (
              <ul className="space-y-2">
                {features.map((f) => (
                  <li key={f.id} className="flex items-baseline gap-2 text-sm">
                    <span
                      className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background:
                          f.priority === "high" ? "#d64848" : f.priority === "low" ? "#c5c9cd" : "#c9a24b",
                      }}
                    />
                    <span style={{ color: INK }}>{f.title}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: SUB }}>
                Say &ldquo;add a feature idea…&rdquo; to build the backlog.
              </p>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
