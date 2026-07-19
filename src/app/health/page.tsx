import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SimpleLine, BodyFatChart, BodyCompChart, MarkerLine } from "@/components/charts";
import { PanelRow } from "@/components/panel-row";
import { HealthUpload } from "@/components/health-upload";
import { DexaRow } from "@/components/dexa-row";
import { NutritionReportButton } from "@/components/nutrition-report-button";
import { OuraBackfillButton } from "@/components/oura-backfill-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Health — LifeOS" };

function fmtDay(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export default async function HealthPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [
    { data: weights },
    { data: latestMetrics },
    { data: macros },
    { data: oura },
    { data: ouraToken },
    { data: dexas },
    { data: panels },
    { data: recentWorkouts },
    { data: reports },
  ] = await Promise.all([
    supabase
      .from("health_metrics")
      .select("date, value")
      .eq("type", "weight")
      .order("date")
      .limit(365),
    supabase
      .from("health_metrics")
      .select("type, value, unit, date")
      .order("date", { ascending: false })
      .limit(30),
    supabase.from("macros").select("date, protein_g, carbs_g, fat_g, calories").order("date", { ascending: false }).limit(7),
    supabase.from("oura_daily").select("date, readiness, sleep_score, hrv, resting_hr, total_sleep_hours").order("date").limit(4000),
    supabase.from("oura_tokens").select("user_id").maybeSingle(),
    supabase.from("dexa_scans").select("id, date, body_fat_pct, lean_mass_lb, fat_mass_lb, note").order("date"),
    supabase.from("blood_panels").select("id, date, note, extracted_json, created_at").order("date", { ascending: false, nullsFirst: false }),
    supabase.from("workouts").select("date, type, detail").order("date", { ascending: false }).limit(7),
    supabase.from("weekly_reports").select("week_start, content, created_at").order("week_start", { ascending: false }).limit(1),
  ]);

  const weightPoints = (weights ?? []).map((w) => ({
    date: fmtDay(String(w.date)),
    value: Number(w.value),
  }));
  const latestWeight = weights?.length ? Number(weights[weights.length - 1].value) : null;

  // Body-fat series: DEXA points verified; between/after scans estimate from
  // weight assuming lean mass constant since the last scan.
  const dexaList = (dexas ?? []).filter((d) => d.date && d.body_fat_pct != null);
  const bodyFatPoints: {
    date: string;
    estimate: number | null;
    verified: number | null;
    note?: string | null;
  }[] = [];
  const bodyCompPoints: {
    date: string;
    leanEst: number | null;
    fatEst: number | null;
    leanVerified: number | null;
    fatVerified: number | null;
    note?: string | null;
  }[] = [];
  if (dexaList.length) {
    const weightByDate = (weights ?? []).map((w) => ({ date: String(w.date), value: Number(w.value) }));
    for (const w of weightByDate) {
      const lastDexa = [...dexaList].reverse().find((d) => String(d.date) <= w.date);
      if (!lastDexa?.lean_mass_lb) continue;
      const exact = dexaList.find((d) => String(d.date) === w.date);
      const lean = Number(lastDexa.lean_mass_lb);
      const fatMass = Math.max(0, w.value - lean);
      const estBf = Math.max(0, (fatMass / w.value) * 100);
      bodyFatPoints.push({
        date: fmtDay(w.date),
        estimate: Number(estBf.toFixed(1)),
        verified: exact ? Number(exact.body_fat_pct) : null,
        note: exact?.note ?? null,
      });
      bodyCompPoints.push({
        date: fmtDay(w.date),
        leanEst: lean,
        fatEst: Number(fatMass.toFixed(1)),
        leanVerified: exact?.lean_mass_lb != null ? Number(exact.lean_mass_lb) : null,
        fatVerified: exact?.fat_mass_lb != null ? Number(exact.fat_mass_lb) : null,
        note: exact?.note ?? null,
      });
    }
    for (const d of dexaList) {
      if (!bodyFatPoints.some((p) => p.date === fmtDay(String(d.date)))) {
        bodyFatPoints.push({
          date: fmtDay(String(d.date)),
          estimate: null,
          verified: Number(d.body_fat_pct),
          note: d.note ?? null,
        });
        bodyCompPoints.push({
          date: fmtDay(String(d.date)),
          leanEst: null,
          fatEst: null,
          leanVerified: d.lean_mass_lb != null ? Number(d.lean_mass_lb) : null,
          fatVerified: d.fat_mass_lb != null ? Number(d.fat_mass_lb) : null,
          note: d.note ?? null,
        });
      }
    }
  }
  const latestReport = reports?.[0];

  // Marker trends across panels — grouped by normalized marker name so
  // "Testosterone, Total" and "Testosterone Total" line up.
  type PanelMarker = { name: string; value: number; unit?: string; flag?: string | null };
  const markerSeries = new Map<
    string,
    { label: string; unit?: string; points: { date: string; value: number; note: string | null }[] }
  >();
  const datedPanels = (panels ?? [])
    .filter((p) => p.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const p of datedPanels) {
    const markers = Array.isArray((p.extracted_json as { markers?: PanelMarker[] })?.markers)
      ? (p.extracted_json as { markers: PanelMarker[] }).markers
      : [];
    for (const m of markers) {
      if (typeof m.value !== "number" || !m.name) continue;
      const key = m.name.toLowerCase().replace(/[^a-z0-9]/g, "");
      const entry = markerSeries.get(key) ?? { label: m.name, unit: m.unit, points: [] };
      entry.label = m.name;
      entry.unit = m.unit ?? entry.unit;
      entry.points.push({ date: fmtDay(String(p.date)), value: m.value, note: p.note ?? null });
      markerSeries.set(key, entry);
    }
  }
  const trendedMarkers = [...markerSeries.values()]
    .filter((m) => m.points.length >= 2)
    .sort((a, b) => a.label.localeCompare(b.label));

  const latest = (type: string) => latestMetrics?.find((m) => m.type === type);
  const bpSys = latest("blood_pressure_sys");
  const bpDia = latest("blood_pressure_dia");
  const rhr = latest("resting_hr");
  const ouraRows = oura ?? [];
  const lastOura = ouraRows[ouraRows.length - 1];
  const ouraConnected = !!ouraToken;

  // Oura history charts — labels carry the year once the span exceeds ~6 months
  const ouraSpanDays =
    ouraRows.length >= 2
      ? (new Date(String(ouraRows[ouraRows.length - 1].date)).getTime() -
          new Date(String(ouraRows[0].date)).getTime()) /
        86400000
      : 0;
  const fmtOuraDay = (d: string) => {
    const dt = new Date(d + "T12:00:00");
    return ouraSpanDays > 200
      ? `${dt.toLocaleDateString("en-US", { month: "short" })} '${String(dt.getFullYear()).slice(2)}`
      : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };
  const ouraSeries = (key: "readiness" | "sleep_score" | "hrv" | "resting_hr" | "total_sleep_hours") =>
    ouraRows
      .filter((r) => r[key] != null)
      .map((r) => ({ date: fmtOuraDay(String(r.date)), value: Number(r[key]) }));

  // Monthly averages — improvement over time, as far back as the data goes
  const fmtMonthLabel = (m: string) => {
    const dt = new Date(m + "-15T12:00:00");
    return `${dt.toLocaleDateString("en-US", { month: "short" })} '${String(dt.getFullYear()).slice(2)}`;
  };
  const monthlyAvg = (pairs: { m: string; v: number }[]) => {
    const agg = new Map<string, { s: number; n: number }>();
    for (const { m, v } of pairs) {
      const a = agg.get(m) ?? { s: 0, n: 0 };
      a.s += v;
      a.n++;
      agg.set(m, a);
    }
    return [...agg.entries()]
      .sort()
      .map(([m, a]) => ({ date: fmtMonthLabel(m), value: Number((a.s / a.n).toFixed(1)) }));
  };
  const ouraMonthly = (key: "readiness" | "sleep_score" | "hrv" | "resting_hr" | "total_sleep_hours") =>
    monthlyAvg(
      ouraRows
        .filter((r) => r[key] != null)
        .map((r) => ({ m: String(r.date).slice(0, 7), v: Number(r[key]) }))
    );
  const monthlyMetrics = [
    { label: "Weight (avg lb)", data: monthlyAvg((weights ?? []).map((w) => ({ m: String(w.date).slice(0, 7), v: Number(w.value) }))), unit: "lb" },
    { label: "Readiness (avg)", data: ouraMonthly("readiness"), unit: "" },
    { label: "Sleep score (avg)", data: ouraMonthly("sleep_score"), unit: "" },
    { label: "HRV (avg ms)", data: ouraMonthly("hrv"), unit: "ms" },
    { label: "Resting HR (avg bpm)", data: ouraMonthly("resting_hr"), unit: "bpm" },
    { label: "Total sleep (avg h)", data: ouraMonthly("total_sleep_hours"), unit: "h" },
  ].filter((mtr) => mtr.data.length >= 2);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
        <div className="flex items-baseline gap-4">
          <Link href="/" className="text-lg font-semibold tracking-tight hover:text-neutral-300">
            LifeOS
          </Link>
          <span className="text-sm text-neutral-400">Health</span>
        </div>
        <nav className="flex gap-4 text-xs text-neutral-400">
          <Link href="/" className="hover:text-neutral-200">Dashboard</Link>
          <Link href="/transactions" className="hover:text-neutral-200">Transactions</Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-4 px-4 py-6 sm:px-6">
        <section className="grid gap-4 sm:grid-cols-4">
          <Stat label="Weight" value={latestWeight ? `${latestWeight} lb` : "—"} sub="say “weighed 178”" />
          <Stat
            label="Blood pressure"
            value={bpSys && bpDia ? `${Number(bpSys.value)}/${Number(bpDia.value)}` : "—"}
            sub="say “BP 118 over 76”"
          />
          <Stat label="Resting HR" value={rhr ? `${Number(rhr.value)} bpm` : lastOura?.resting_hr ? `${lastOura.resting_hr} bpm` : "—"} sub="chat or Oura" />
          <Stat
            label="Oura readiness"
            value={lastOura?.readiness != null ? String(lastOura.readiness) : "—"}
            sub={lastOura ? `sleep ${lastOura.sleep_score ?? "—"} · ${lastOura.total_sleep_hours ?? "—"}h` : "not synced"}
          />
        </section>

        {!ouraConnected && (
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-medium">Connect Oura</h2>
                <p className="mt-1 text-xs text-neutral-500">
                  Nightly sync of readiness, sleep score, HRV, and resting heart rate.
                </p>
              </div>
              <a
                href="/api/oura/connect"
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-black hover:opacity-90"
              >
                Connect →
              </a>
            </div>
          </section>
        )}

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <h2 className="mb-3 text-sm font-medium">Weight</h2>
          <SimpleLine data={weightPoints} valueLabel="Weight" unit="lb" />
        </section>

        {ouraConnected && (
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium">
                Oura history{" "}
                <span className="text-neutral-500">({ouraRows.length} days)</span>
              </h2>
              <OuraBackfillButton />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">Readiness</h3>
                <SimpleLine data={ouraSeries("readiness")} valueLabel="Readiness" />
              </div>
              <div>
                <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">Sleep score</h3>
                <SimpleLine data={ouraSeries("sleep_score")} valueLabel="Sleep score" />
              </div>
              <div>
                <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">HRV</h3>
                <SimpleLine data={ouraSeries("hrv")} valueLabel="HRV" unit="ms" />
              </div>
              <div>
                <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">Resting HR</h3>
                <SimpleLine data={ouraSeries("resting_hr")} valueLabel="Resting HR" unit="bpm" />
              </div>
              <div className="sm:col-span-2">
                <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">Total sleep</h3>
                <SimpleLine data={ouraSeries("total_sleep_hours")} valueLabel="Sleep" unit="h" />
              </div>
            </div>
          </section>
        )}

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">
              Body fat <span className="text-neutral-500">— solid dots verified (DEXA), dashed estimated</span>
            </h2>
            <HealthUpload kind="dexa" label="+ Upload DEXA PDF" />
          </div>
          <BodyFatChart points={bodyFatPoints} />
          <div className="mt-4">
            <h3 className="mb-2 text-xs uppercase tracking-wider text-neutral-500">
              Lean vs fat mass
            </h3>
            <BodyCompChart points={bodyCompPoints} />
          </div>
          {(dexas ?? []).length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {(dexas ?? []).map((d) => (
                <DexaRow
                  key={d.id}
                  id={d.id}
                  date={d.date ? String(d.date) : null}
                  bodyFatPct={d.body_fat_pct != null ? Number(d.body_fat_pct) : null}
                  leanLb={d.lean_mass_lb != null ? Number(d.lean_mass_lb) : null}
                  fatLb={d.fat_mass_lb != null ? Number(d.fat_mass_lb) : null}
                  note={d.note ?? null}
                />
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">
              Weekly nutrition report
              {latestReport && (
                <span className="ml-2 text-xs font-normal text-neutral-500">
                  week of {String(latestReport.week_start)}
                </span>
              )}
            </h2>
            <NutritionReportButton />
          </div>
          {latestReport ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-300">
              {latestReport.content}
            </p>
          ) : (
            <p className="text-xs text-neutral-500">
              Dictate what you eat (&ldquo;300g potatoes and two eggs&rdquo;) — macros and
              micronutrients get estimated per meal, and every Sunday night this report tells you
              what to keep, reduce, and add. Or hit Generate now once you&apos;ve logged a few days.
            </p>
          )}
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">Macros · last 7 days</h2>
            {macros?.length ? (
              <ul className="space-y-1.5 text-sm">
                {macros.map((m) => (
                  <li key={String(m.date)} className="flex items-baseline gap-2">
                    <span className="w-16 shrink-0 text-xs text-neutral-500">{fmtDay(String(m.date))}</span>
                    <span className="tabular-nums">
                      {m.protein_g ?? "—"}p · {m.carbs_g ?? "—"}c · {m.fat_g ?? "—"}f
                    </span>
                    <span className="ml-auto text-xs text-neutral-500">{m.calories ?? "—"} cal</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-500">Say &ldquo;log 180 protein, 220 carbs, 60 fat&rdquo;.</p>
            )}
          </section>

          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">Workouts · recent</h2>
            {recentWorkouts?.length ? (
              <ul className="space-y-1.5 text-sm">
                {recentWorkouts.map((w, i) => (
                  <li key={i} className="flex items-baseline gap-2">
                    <span className="w-16 shrink-0 text-xs text-neutral-500">{fmtDay(String(w.date))}</span>
                    <span>{w.type}</span>
                    {w.detail && <span className="truncate text-xs text-neutral-500">{w.detail}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-500">Say &ldquo;hit push day&rdquo; after the gym.</p>
            )}
          </section>
        </div>

        {monthlyMetrics.length > 0 && (
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">
              Monthly averages{" "}
              <span className="text-neutral-500">— trend over everything on record</span>
            </h2>
            <div className="grid gap-5 sm:grid-cols-2">
              {monthlyMetrics.map((mtr) => (
                <div key={mtr.label}>
                  <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">
                    {mtr.label}
                  </h3>
                  <SimpleLine data={mtr.data} valueLabel={mtr.label} unit={mtr.unit} />
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium">Blood panels</h2>
            <HealthUpload kind="blood" label="+ Upload blood panel PDF" />
          </div>
          {panels?.length ? (
            <div className="space-y-3">
              {panels.map((p) => (
                <PanelRow
                  key={p.id}
                  id={p.id}
                  date={p.date ? String(p.date) : null}
                  note={p.note ?? null}
                  markers={
                    Array.isArray((p.extracted_json as { markers?: unknown[] })?.markers)
                      ? ((p.extracted_json as { markers: { name: string; value: number; unit?: string; flag?: string | null }[] }).markers)
                      : []
                  }
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">
              Upload a lab PDF — markers get extracted automatically and charted over time.
            </p>
          )}
        </section>

        {trendedMarkers.length > 0 && (
          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="mb-3 text-sm font-medium">
              Marker trends{" "}
              <span className="text-neutral-500">
                — {trendedMarkers.length} markers with 2+ panels; hover shows panel notes
              </span>
            </h2>
            <div className="grid gap-5 sm:grid-cols-2">
              {trendedMarkers.map((m) => (
                <div key={m.label}>
                  <h3 className="mb-1.5 text-xs uppercase tracking-wider text-neutral-500">
                    {m.label}
                    {m.unit ? ` (${m.unit})` : ""}
                  </h3>
                  <MarkerLine data={m.points} label={m.label} unit={m.unit} />
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
      <p className="text-xs uppercase tracking-wider text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-neutral-500">{sub}</p>
    </div>
  );
}
