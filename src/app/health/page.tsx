import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { canonicalizeMarker } from "@/lib/markers";
import { HealthUpload } from "@/components/health-upload";
import { DexaRow } from "@/components/dexa-row";
import { PanelRow } from "@/components/panel-row";
import { OuraBackfillButton } from "@/components/oura-backfill-button";
import { ExportButtons } from "@/components/export-buttons";
import { HU } from "@/lib/palette";
import {
  CollapsibleCategory,
  ColumnHeads,
  MetricRow,
  ExpandDetail,
  type RowStatus,
} from "@/components/health-ui";
import { LightTrend } from "@/components/light-trend";
import { BodyFatChart } from "@/components/charts";
import { BpTrend, type BpPoint } from "@/components/bp-trend";
import { CorrelationChart, type CorrelationPoint } from "@/components/correlation-chart";

export const dynamic = "force-dynamic";
export const metadata = { title: "Health Data — LifeOS" };

function fmtDay(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
// Like fmtDay but keeps the year on non-current-year dates — the DEXA series
// spans multiple years, and "May 16" vs "May 7" a year apart is unreadable.
function fmtDayY(d: string) {
  const dt = new Date(d + "T12:00:00");
  const base = dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return dt.getFullYear() === new Date().getFullYear()
    ? base
    : `${base} '${String(dt.getFullYear()).slice(2)}`;
}
function fmtLong(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
function fmtMonthLabel(m: string) {
  const dt = new Date(m + "-15T12:00:00");
  return `${dt.toLocaleDateString("en-US", { month: "short" })} '${String(dt.getFullYear()).slice(2)}`;
}

// "3.4 - 10.8", "0-80", "< 5", "> 40" → {min, max}
function parseRange(ref: string | null | undefined): { min: number; max: number } | null {
  if (!ref) return null;
  const nums = ref.match(/-?\d+\.?\d*/g)?.map(Number) ?? [];
  if (/^\s*[<≤]/.test(ref) && nums.length === 1) return { min: 0, max: nums[0] };
  if (/^\s*[>≥]/.test(ref) && nums.length === 1) return { min: nums[0], max: nums[0] * 2 };
  if (nums.length >= 2 && nums[1] > nums[0]) return { min: nums[0], max: nums[1] };
  return null;
}

function monthlyAvg(pairs: { m: string; v: number }[]) {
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
    { data: bpRows },
    { data: oura },
    { data: ouraToken },
    { data: dexas },
    { data: panels },
    { data: recentWorkouts },
    { data: dailyLogs },
  ] = await Promise.all([
    supabase.from("health_metrics").select("date, value, created_at").eq("type", "weight").order("date").order("created_at").limit(730),
    supabase.from("health_metrics").select("type, value, unit, date").order("date", { ascending: false }).limit(40),
    supabase
      .from("health_metrics")
      .select("type, value, date")
      .like("type", "blood_pressure%")
      .order("date")
      .limit(1000),
    supabase.from("oura_daily").select("date, readiness, sleep_score, hrv, resting_hr, total_sleep_hours").order("date").limit(4000),
    supabase.from("oura_tokens").select("user_id").maybeSingle(),
    supabase.from("dexa_scans").select("id, date, body_fat_pct, lean_mass_lb, fat_mass_lb, note").order("date"),
    supabase.from("blood_panels").select("id, date, note, extracted_json, created_at").order("date", { ascending: false, nullsFirst: false }),
    supabase.from("workouts").select("date, type, detail").order("date", { ascending: false }).limit(7),
    supabase.from("daily_log").select("date, drank_alcohol, drinks, notes").order("date", { ascending: false }).limit(120),
  ]);

  // ---------- Vitals ----------
  // One weigh-in per day: rows arrive date-then-created_at ordered, so a
  // re-log (correction) supersedes the earlier value for that date.
  const weightByDate = new Map<string, number>();
  for (const w of weights ?? []) weightByDate.set(String(w.date), Number(w.value));
  const weightRows = [...weightByDate.entries()].map(([date, value]) => ({ date, value }));
  const latestWeight = weightRows[weightRows.length - 1] ?? null;
  const weightAgo = weightRows.filter(
    (w) => new Date(w.date).getTime() < Date.now() - 30 * 86400000
  );
  const weight30 = weightAgo[weightAgo.length - 1] ?? null;
  const weightDelta = latestWeight && weight30 ? latestWeight.value - weight30.value : null;

  const latestOf = (type: string) => latestMetrics?.find((m) => m.type === type);
  const manualRhr = latestOf("resting_hr");

  // ---------- Blood pressure (per arm, one chart) ----------
  // Legacy un-armed rows count for both arms so old data still trends.
  const bpByDate = new Map<string, BpPoint>();
  for (const r of bpRows ?? []) {
    const d = String(r.date);
    const p = bpByDate.get(d) ?? { date: fmtDay(d) };
    const v = Number(r.value);
    if (r.type === "blood_pressure_sys_left") p.sysLeft = v;
    else if (r.type === "blood_pressure_dia_left") p.diaLeft = v;
    else if (r.type === "blood_pressure_sys_right") p.sysRight = v;
    else if (r.type === "blood_pressure_dia_right") p.diaRight = v;
    else if (r.type === "blood_pressure_sys") { p.sysLeft ??= v; p.sysRight ??= v; }
    else if (r.type === "blood_pressure_dia") { p.diaLeft ??= v; p.diaRight ??= v; }
    bpByDate.set(d, p);
  }
  const bpSeries = [...bpByDate.values()];
  const bpLatest = bpSeries[bpSeries.length - 1] ?? null;
  const bpLatestDate = [...bpByDate.keys()].pop() ?? null;
  // Reading of record = the higher arm (standard clinical practice)
  const bpSysMax = bpLatest ? Math.max(bpLatest.sysLeft ?? 0, bpLatest.sysRight ?? 0) || null : null;
  const bpDiaMax = bpLatest ? Math.max(bpLatest.diaLeft ?? 0, bpLatest.diaRight ?? 0) || null : null;
  const bpStatus: RowStatus =
    bpSysMax != null && bpDiaMax != null && bpSysMax <= 120 && bpDiaMax <= 80 ? "optimal" : "out";
  const fmtArm = (s?: number | null, d?: number | null) =>
    s != null && d != null ? `${s}/${d}` : null;

  // ---------- Oura ----------
  const ouraRows = oura ?? [];
  const lastOura = ouraRows[ouraRows.length - 1];
  // The token row is owner-only; the coach still sees the synced data, so
  // "connected" also means "there is Oura data to show".
  const ouraConnected = !!ouraToken || (oura?.length ?? 0) > 0;
  const ouraVals = (key: "readiness" | "sleep_score" | "hrv" | "resting_hr" | "total_sleep_hours") =>
    ouraRows.filter((r) => r[key] != null).map((r) => ({ date: String(r.date), value: Number(r[key]) }));
  const ouraTrend = (key: "readiness" | "sleep_score" | "hrv" | "resting_hr" | "total_sleep_hours") => {
    const vals = ouraVals(key);
    return vals.length > 90
      ? monthlyAvg(vals.map((v) => ({ m: v.date.slice(0, 7), v: v.value })))
      : vals.map((v) => ({ date: fmtDay(v.date), value: v.value }));
  };

  // ---------- Blood markers ----------
  type PanelMarker = { name: string; value: number; unit?: string; ref_range?: string | null; flag?: string | null };
  const datedPanels = (panels ?? [])
    .filter((p) => p.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const markerMap = new Map<
    string,
    {
      label: string;
      unit?: string;
      ref?: string | null;
      latest: PanelMarker;
      latestDate: string;
      latestNote: string | null;
      points: { date: string; value: number; note: string | null }[];
    }
  >();
  for (const p of datedPanels) {
    const markers = Array.isArray((p.extracted_json as { markers?: PanelMarker[] })?.markers)
      ? (p.extracted_json as { markers: PanelMarker[] }).markers
      : [];
    for (const m of markers) {
      if (typeof m.value !== "number" || !m.name) continue;
      // Canonical identity across labs: Platelets = PLATELET COUNT,
      // Testosterone = TESTOSTERONE TOTAL MS, all free-T variants merge, etc.
      const { key, label } = canonicalizeMarker(m.name);
      const entry =
        markerMap.get(key) ??
        ({ label, unit: m.unit, ref: m.ref_range, latest: m, latestDate: String(p.date), latestNote: p.note ?? null, points: [] } as NonNullable<
          ReturnType<typeof markerMap.get>
        >);
      entry.label = label;
      entry.unit = m.unit ?? entry.unit;
      entry.ref = m.ref_range ?? entry.ref;
      entry.latest = m;
      entry.latestDate = String(p.date);
      entry.latestNote = p.note ?? null;
      // one point per date (duplicate panel uploads collapse)
      const dateLabel = fmtDay(String(p.date));
      entry.points = entry.points.filter((pt) => pt.date !== dateLabel);
      entry.points.push({ date: dateLabel, value: m.value, note: p.note ?? null });
      markerMap.set(key, entry);
    }
  }
  const markerList = [...markerMap.values()].sort((a, b) => a.label.localeCompare(b.label));
  const optimalCount = markerList.filter((m) => !m.latest.flag).length;
  const outCount = markerList.filter((m) => !!m.latest.flag).length;

  // ---------- Hero ----------
  const score =
    lastOura?.readiness != null && lastOura?.sleep_score != null
      ? Math.round((Number(lastOura.readiness) + Number(lastOura.sleep_score)) / 2)
      : lastOura?.readiness != null
        ? Number(lastOura.readiness)
        : null;
  const scoreSeries = monthlyAvg(
    ouraRows
      .filter((r) => r.readiness != null)
      .map((r) => ({ m: String(r.date).slice(0, 7), v: Number(r.readiness) }))
  ).slice(-8);
  const heroLine = (() => {
    if (scoreSeries.length < 2) return null;
    const vals = scoreSeries.map((s) => s.value);
    const min = Math.min(...vals);
    const span = Math.max(...vals) - min || 1;
    const w = 400;
    const h = 70;
    const pts = vals.map((v, i) => ({
      x: (i / (vals.length - 1)) * (w - 16) + 8,
      y: h - 8 - ((v - min) / span) * (h - 20),
    }));
    return { pts, w, h, labels: scoreSeries.map((s) => s.date) };
  })();

  // Label the composite with the date of the data, not today — they can differ
  // when a sync falls behind.
  const asOf = lastOura
    ? new Date(String(lastOura.date) + "T12:00:00").toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "—";

  // ---------- DEXA ----------
  const dexaList = (dexas ?? []).filter((d) => d.date && d.body_fat_pct != null);
  const latestDexa = dexaList[dexaList.length - 1];
  // Estimate between scans: anchor each weigh-in to the latest prior scan,
  // take the weigh-in nearest that scan as the scale baseline, and count
  // weight change since the baseline as fat change. This pins the line to the
  // DEXA percentage itself — the old scale-weight-minus-DEXA-lean formula
  // counted bone and the scale-vs-DEXA offset as fat and read ~10 pts high.
  type BfPoint = { date: string; estimate: number | null; verified: number | null; note: string | null };
  const bfPoints: BfPoint[] = [];
  if (dexaList.length) {
    const anchors = dexaList.map((d) => {
      let w0: { date: string; value: number } | null = null;
      let gap = Infinity;
      for (const w of weightRows) {
        const g = Math.abs(new Date(w.date).getTime() - new Date(String(d.date)).getTime());
        if (g < gap) { gap = g; w0 = w; }
      }
      return { date: String(d.date), bf: Number(d.body_fat_pct), note: d.note ?? null, w0 };
    });
    const bridged = new Set<string>();
    for (const w of weightRows) {
      if (anchors.some((a) => a.date === w.date)) continue;
      const a = [...anchors].reverse().find((x) => x.date <= w.date) ?? anchors[0];
      if (!a.w0) continue;
      const fat0 = (a.w0.value * a.bf) / 100;
      const est = ((fat0 + (w.value - a.w0.value)) / w.value) * 100;
      bfPoints.push({ date: w.date, estimate: Number(est.toFixed(1)), verified: null, note: null });
      bridged.add(a.date);
    }
    for (const a of anchors) {
      // dashed line continues out of a scan only where weigh-ins follow it
      bfPoints.push({ date: a.date, estimate: bridged.has(a.date) ? a.bf : null, verified: a.bf, note: a.note });
    }
    bfPoints.sort((x, y) => x.date.localeCompare(y.date));
  }
  const bfChart = bfPoints.map((p) => ({ ...p, date: fmtDayY(p.date) }));
  const bfSpark = bfPoints
    .map((p) => p.estimate ?? p.verified)
    .filter((v): v is number => v != null);

  const shell = await getShellData(supabase);

  // ---------- Correlations (Phase 6) ----------
  // Convention: daily_log.date is the night it happened, so the morning-after
  // Oura scores live on the following date.
  const drankNights = new Set(
    (dailyLogs ?? []).filter((l) => l.drank_alcohol === true).map((l) => String(l.date))
  );
  const prevDay = (d: string) => {
    const dt = new Date(d + "T12:00:00");
    dt.setDate(dt.getDate() - 1);
    return dt.toISOString().slice(0, 10);
  };
  const last60 = ouraRows.slice(-60);
  const corrSeries: CorrelationPoint[] = last60.map((r) => ({
    date: fmtDay(String(r.date)),
    readiness: r.readiness != null ? Number(r.readiness) : null,
    sleep: r.sleep_score != null ? Number(r.sleep_score) : null,
    drankPrevNight: drankNights.has(prevDay(String(r.date))),
  }));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
  const afterDrink = last60.filter((r) => r.readiness != null && drankNights.has(prevDay(String(r.date))));
  const soberDays = last60.filter((r) => r.readiness != null && !drankNights.has(prevDay(String(r.date))));
  const readinessAfterDrink = avg(afterDrink.map((r) => Number(r.readiness)));
  const readinessSober = avg(soberDays.map((r) => Number(r.readiness)));
  const sleepAfterDrink = avg(afterDrink.filter((r) => r.sleep_score != null).map((r) => Number(r.sleep_score)));
  const sleepSober = avg(soberDays.filter((r) => r.sleep_score != null).map((r) => Number(r.sleep_score)));
  const drinkNightCount = (dailyLogs ?? []).filter((l) => l.drank_alcohol === true).length;
  const recentLogs = (dailyLogs ?? []).slice(0, 7);

  return (
    <AppShell active="health" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl" style={{ color: HU.ink }}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-4xl font-medium tracking-tight" style={{ color: HU.ink }}>
            Health Data{" "}
            <span
              className="inline-block -translate-y-1 rounded-full border px-2 text-xl"
              style={{ borderColor: HU.accent, color: HU.accent }}
            >
              +
            </span>
          </h1>
          {shell.role !== "demo" && <ExportButtons />}
        </div>
        <p className="mt-2 text-xs font-semibold" style={{ color: HU.ink }}>
          View your key health indicators and trends
        </p>

        {/* ---------- HERO ---------- */}
        <section
          className="mt-5 overflow-hidden rounded-2xl p-6 text-white sm:p-8"
          style={{
            background:
              "radial-gradient(120% 160% at 85% 110%, #c14b1b 0%, #7a2e12 32%, #3a150a 62%, #1c0d08 100%)",
          }}
        >
          <div className="grid gap-6 sm:grid-cols-[220px_1fr]">
            <div className="flex flex-col items-center justify-center text-center">
              <p className="text-[11px] font-semibold tracking-[0.2em]">✚ LIFEOS HEALTH</p>
              <p className="mt-4 text-6xl font-semibold">
                {latestWeight ? latestWeight.value.toFixed(1) : "—"}
              </p>
              <p className="mt-2 text-[11px] font-semibold tracking-[0.2em] text-white/80">
                CURRENT WEIGHT (LB)
              </p>
              {weightDelta != null && (
                <p className="mt-2 text-sm font-medium" style={{ color: "#46c08a" }}>
                  {weightDelta <= 0 ? "▼" : "▲"} {Math.abs(weightDelta).toFixed(1)} lb vs 30 days ago
                </p>
              )}
              {latestWeight && (
                <p className="mt-1 text-xs text-white/60">Updated {fmtLong(latestWeight.date)}</p>
              )}
            </div>

            <div className="space-y-4">
              <div
                className="rounded-xl p-5"
                style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.18)" }}
              >
                <p className="text-sm font-semibold">LifeOS Score ⓘ</p>
                <div className="mt-2 flex flex-wrap items-end gap-6">
                  <p className="text-5xl font-semibold">
                    {score ?? "N/A"}
                    <span className="text-lg font-normal text-white/70"> /100</span>
                  </p>
                  {heroLine && (
                    <svg width={heroLine.w} height={heroLine.h + 16} className="max-w-full">
                      <polyline
                        points={heroLine.pts.map((p) => `${p.x},${p.y}`).join(" ")}
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth={2}
                      />
                      <circle
                        cx={heroLine.pts[heroLine.pts.length - 1].x}
                        cy={heroLine.pts[heroLine.pts.length - 1].y}
                        r={4}
                        fill="#ffffff"
                      />
                      {heroLine.labels.map((l, i) =>
                        i % Math.ceil(heroLine.labels.length / 4) === 0 || i === heroLine.labels.length - 1 ? (
                          <text
                            key={i}
                            x={heroLine.pts[i].x}
                            y={heroLine.h + 12}
                            fontSize={10}
                            fill="rgba(255,255,255,0.6)"
                            textAnchor="middle"
                          >
                            {l}
                          </text>
                        ) : null
                      )}
                    </svg>
                  )}
                </div>
                <p className="mt-2 text-xs text-white/60">
                  readiness + sleep composite · as of {asOf}
                </p>
              </div>

              <div
                className="rounded-xl p-5"
                style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.18)" }}
              >
                <p className="text-sm font-semibold">Biomarkers</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span
                    className="rounded-full border px-3 py-1 text-xs font-medium"
                    style={{ borderColor: "#46c08a", color: "#8fdcb8" }}
                  >
                    ● {optimalCount} In range
                  </span>
                  <span
                    className="rounded-full border px-3 py-1 text-xs font-medium"
                    style={{ borderColor: "#e0704d", color: "#f0a184" }}
                  >
                    ● {outCount} Out of range
                  </span>
                </div>
                {markerList.length > 0 && (
                  <div className="mt-3 flex h-1.5 w-full overflow-hidden rounded-full">
                    <div style={{ width: `${(optimalCount / markerList.length) * 100}%`, background: "#46c08a" }} />
                    <div style={{ width: `${(outCount / markerList.length) * 100}%`, background: "#e0704d" }} />
                  </div>
                )}
                <p className="mt-2 text-xs text-white/60">
                  {markerList.length} biomarkers tracked across {datedPanels.length} panels
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- VITALS ---------- */}
        <CollapsibleCategory name="Vitals">
        <ColumnHeads />
        <div style={{ borderBottom: `1px solid ${HU.hairline}` }}>
          {latestWeight && (
            <MetricRow
              name="Weight"
              value={latestWeight.value.toFixed(1)}
              unit="lb"
              status="normal"
              range={null}
              spark={weightRows.slice(-20).map((w) => w.value)}
            >
              <ExpandDetail
                status="normal"
                statusLabel="Tracked"
                value={latestWeight.value.toFixed(1)}
                unit="lb"
                lastUpdated={fmtLong(latestWeight.date)}
                description="Morning weigh-ins logged by voice. Drives the body-fat estimate between DEXA scans."
                trend={
                  weightRows.length >= 2 ? (
                    <LightTrend
                      data={
                        weightRows.length > 90
                          ? monthlyAvg(weightRows.map((w) => ({ m: w.date.slice(0, 7), v: w.value })))
                          : weightRows.map((w) => ({ date: fmtDay(w.date), value: w.value }))
                      }
                      label="Weight"
                      unit="lb"
                    />
                  ) : null
                }
              />
            </MetricRow>
          )}
          {bpLatest && bpSysMax != null && (
            <MetricRow
              name="Blood Pressure"
              value={[
                fmtArm(bpLatest.sysLeft, bpLatest.diaLeft) && `L ${fmtArm(bpLatest.sysLeft, bpLatest.diaLeft)}`,
                fmtArm(bpLatest.sysRight, bpLatest.diaRight) && `R ${fmtArm(bpLatest.sysRight, bpLatest.diaRight)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              unit="mmHg"
              status={bpStatus}
              range={{ min: 90, max: 120, value: bpSysMax }}
              rangeText="90 – 120 mmHg"
            >
              <ExpandDetail
                status={bpStatus}
                statusLabel={bpStatus === "optimal" ? "Optimal" : "Elevated"}
                value={`${bpSysMax}/${bpDiaMax}`}
                unit="mmHg (higher arm)"
                lastUpdated={bpLatestDate ? fmtLong(bpLatestDate) : null}
                description="Both arms tracked — solid lines are systolic, dashed are diastolic; blue = left arm, coral = right. A persistent 10+ mmHg gap between arms is worth mentioning to a doctor."
                rangeText="≤ 120 / ≤ 80 mmHg"
                trend={<BpTrend data={bpSeries} />}
              />
            </MetricRow>
          )}
          {(manualRhr || lastOura?.resting_hr != null) && (
            <MetricRow
              name="Resting Heart Rate"
              value={String(Number(manualRhr?.value ?? lastOura?.resting_hr))}
              unit="bpm"
              status="normal"
              range={{ min: 40, max: 80, value: Number(manualRhr?.value ?? lastOura?.resting_hr) }}
              rangeText="40 – 80 bpm"
              spark={ouraVals("resting_hr").slice(-20).map((v) => v.value)}
            >
              <ExpandDetail
                status="normal"
                statusLabel="Normal"
                value={String(Number(manualRhr?.value ?? lastOura?.resting_hr))}
                unit="bpm"
                lastUpdated={manualRhr ? fmtLong(String(manualRhr.date)) : lastOura ? fmtLong(String(lastOura.date)) : null}
                rangeText="40 – 80 bpm"
                trend={
                  ouraVals("resting_hr").length >= 2 ? (
                    <LightTrend data={ouraTrend("resting_hr")} label="Resting HR" unit="bpm" />
                  ) : null
                }
              />
            </MetricRow>
          )}
        </div>
        </CollapsibleCategory>

        {/* ---------- OURA ---------- */}
        <CollapsibleCategory
          name="Oura"
          action={
            shell.role === "coach" ? null : ouraConnected ? (
              <OuraBackfillButton />
            ) : (
              <a
                href="/api/oura/connect"
                className="rounded-lg px-3.5 py-2 text-xs font-semibold text-white"
                style={{ background: HU.accent }}
              >
                Connect Oura →
              </a>
            )
          }
        >
        {ouraConnected && lastOura ? (
          <>
            {(() => {
              const lastDay = String(lastOura.date);
              const ageDays = Math.floor((Date.parse(new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })) - Date.parse(lastDay)) / 86400000);
              if (ageDays < 3) return null;
              return (
                <div
                  className="mb-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
                  style={{ background: "#fdf3e8", color: "#b8763a" }}
                >
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide" style={{ background: "#f3d9bd" }}>
                    stale
                  </span>
                  Last night synced {fmtLong(lastDay)} — {ageDays} days ago. The ring hasn&apos;t uploaded since; the values
                  below are from then, not current.
                </div>
              );
            })()}
            <ColumnHeads />
            <div style={{ borderBottom: `1px solid ${HU.hairline}` }}>
              {(
                [
                  { key: "readiness", name: "Readiness", unit: "", range: { min: 40, max: 100 }, text: "70 – 100" },
                  { key: "sleep_score", name: "Sleep Score", unit: "", range: { min: 40, max: 100 }, text: "70 – 100" },
                  { key: "hrv", name: "HRV", unit: "ms", range: null, text: "higher = better · vs your baseline" },
                  { key: "resting_hr", name: "Resting HR (sleep)", unit: "bpm", range: { min: 40, max: 80 }, text: "lower = better · 40 – 80 bpm" },
                  { key: "total_sleep_hours", name: "Total Sleep", unit: "h", range: { min: 6, max: 9 }, text: "7 – 9 h" },
                ] as const
              ).map((cfg) => {
                const vals = ouraVals(cfg.key);
                if (!vals.length) return null;
                const latest = vals[vals.length - 1];
                const status: RowStatus =
                  cfg.key === "readiness" || cfg.key === "sleep_score"
                    ? latest.value >= 85
                      ? "optimal"
                      : latest.value >= 70
                        ? "normal"
                        : "out"
                    : "normal";
                return (
                  <MetricRow
                    key={cfg.key}
                    name={cfg.name}
                    value={String(latest.value)}
                    unit={cfg.unit || null}
                    status={status}
                    range={cfg.range ? { ...cfg.range, value: latest.value } : null}
                    rangeText={cfg.text}
                    spark={vals.slice(-20).map((v) => v.value)}
                  >
                    <ExpandDetail
                      status={status}
                      statusLabel={status === "optimal" ? "Optimal" : status === "out" ? "Low" : "Normal"}
                      value={String(latest.value)}
                      unit={cfg.unit || null}
                      lastUpdated={fmtLong(latest.date)}
                      rangeText={cfg.text}
                      description={
                        cfg.key === "hrv"
                          ? "Higher is better — it means deeper parasympathetic recovery. Chase your own baseline trend, not other people's numbers."
                          : cfg.key === "resting_hr"
                            ? "Lower is better — a falling trend reflects improving cardiovascular fitness and recovery."
                            : undefined
                      }
                      trend={vals.length >= 2 ? <LightTrend data={ouraTrend(cfg.key)} label={cfg.name} unit={cfg.unit} /> : null}
                    />
                  </MetricRow>
                );
              })}
            </div>
          </>
        ) : (
          !ouraConnected && (
            <p className="py-3 text-sm" style={{ color: HU.sub }}>
              Connect your ring to pull full history — readiness, sleep, HRV, resting heart rate.
            </p>
          )
        )}
        </CollapsibleCategory>

        {/* ---------- BLOOD MARKERS ---------- */}
        <CollapsibleCategory
          name="Blood Markers"
          defaultOpen={false}
          action={<HealthUpload kind="blood" label="+ Upload blood panel PDF" />}
        >
        {markerList.length ? (
          <>
            <ColumnHeads />
            <div style={{ borderBottom: `1px solid ${HU.hairline}` }}>
              {markerList.map((m) => {
                const range = parseRange(m.ref);
                const status: RowStatus = m.latest.flag ? "out" : "optimal";
                return (
                  <MetricRow
                    key={m.label}
                    name={m.label}
                    value={String(m.latest.value)}
                    unit={m.unit ?? null}
                    status={status}
                    range={range ? { ...range, value: m.latest.value } : null}
                    rangeText={m.ref ? `${m.ref}${m.unit ? ` ${m.unit}` : ""}` : null}
                    spark={m.points.map((p) => p.value)}
                  >
                    <ExpandDetail
                      status={status}
                      statusLabel={m.latest.flag ? (m.latest.flag === "high" ? "High" : "Low") : "In range"}
                      value={String(m.latest.value)}
                      unit={m.unit ?? null}
                      lastUpdated={fmtLong(m.latestDate)}
                      description={m.latestNote ? `Panel note: ${m.latestNote}` : null}
                      rangeText={m.ref ?? null}
                      trend={m.points.length >= 2 ? <LightTrend data={m.points} label={m.label} unit={m.unit} /> : null}
                    />
                  </MetricRow>
                );
              })}
            </div>
          </>
        ) : (
          <p className="py-3 text-sm" style={{ color: HU.sub }}>
            Upload a lab PDF — every marker is extracted, ranged, and trended here.
          </p>
        )}
        {(panels ?? []).length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="text-xs font-semibold" style={{ color: HU.sub }}>
              Uploaded panels
            </p>
            {(panels ?? []).map((p) => (
              <PanelRow
                key={p.id}
                id={p.id}
                date={p.date ? String(p.date) : null}
                note={p.note ?? null}
                markers={
                  Array.isArray((p.extracted_json as { markers?: unknown[] })?.markers)
                    ? ((p.extracted_json as { markers: PanelMarker[] }).markers)
                    : []
                }
              />
            ))}
          </div>
        )}
        </CollapsibleCategory>

        {/* ---------- BODY COMPOSITION ---------- */}
        <CollapsibleCategory
          name="Body Composition (DEXA)"
          action={<HealthUpload kind="dexa" label="+ Upload DEXA PDF" />}
        >
        {latestDexa ? (
          <>
            <ColumnHeads />
            <div style={{ borderBottom: `1px solid ${HU.hairline}` }}>
              <MetricRow
                name="Body Fat"
                value={String(latestDexa.body_fat_pct)}
                unit="%"
                status="normal"
                range={{ min: 8, max: 20, value: Number(latestDexa.body_fat_pct) }}
                rangeText="8 – 20 %"
                spark={bfSpark.slice(-20)}
              >
                <ExpandDetail
                  status="normal"
                  statusLabel="DEXA verified"
                  value={String(latestDexa.body_fat_pct)}
                  unit="%"
                  lastUpdated={fmtLong(String(latestDexa.date))}
                  description={
                    latestDexa.note
                      ? `Scan note: ${latestDexa.note}`
                      : "Amber dots = DEXA verified. Dashed line = daily estimate from weigh-ins (weight change counted as fat change)."
                  }
                  trend={bfChart.length >= 2 ? <BodyFatChart points={bfChart} /> : null}
                />
              </MetricRow>
              {latestDexa.lean_mass_lb != null && (
                <MetricRow
                  name="Lean Mass"
                  value={String(latestDexa.lean_mass_lb)}
                  unit="lb"
                  status="normal"
                  range={null}
                  spark={dexaList.map((d) => Number(d.lean_mass_lb ?? 0))}
                >
                  <ExpandDetail
                    status="normal"
                    statusLabel="DEXA verified"
                    value={String(latestDexa.lean_mass_lb)}
                    unit="lb"
                    lastUpdated={fmtLong(String(latestDexa.date))}
                    trend={
                      dexaList.length >= 2 ? (
                        <LightTrend
                          data={dexaList.map((d) => ({
                            date: fmtDayY(String(d.date)),
                            value: Number(d.lean_mass_lb ?? 0),
                            note: d.note ?? null,
                          }))}
                          label="Lean mass"
                          unit="lb"
                        />
                      ) : null
                    }
                  />
                </MetricRow>
              )}
              {latestDexa.fat_mass_lb != null && (
                <MetricRow
                  name="Fat Mass"
                  value={String(latestDexa.fat_mass_lb)}
                  unit="lb"
                  status="normal"
                  range={null}
                  spark={dexaList.map((d) => Number(d.fat_mass_lb ?? 0))}
                >
                  <ExpandDetail
                    status="normal"
                    statusLabel="DEXA verified"
                    value={String(latestDexa.fat_mass_lb)}
                    unit="lb"
                    lastUpdated={fmtLong(String(latestDexa.date))}
                    trend={
                      dexaList.length >= 2 ? (
                        <LightTrend
                          data={dexaList.map((d) => ({
                            date: fmtDayY(String(d.date)),
                            value: Number(d.fat_mass_lb ?? 0),
                            note: d.note ?? null,
                          }))}
                          label="Fat mass"
                          unit="lb"
                        />
                      ) : null
                    }
                  />
                </MetricRow>
              )}
            </div>
            <div className="mt-4 space-y-1.5">
              <p className="text-xs font-semibold" style={{ color: HU.sub }}>
                Scans
              </p>
              <ul className="space-y-1.5">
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
            </div>
          </>
        ) : (
          <p className="py-3 text-sm" style={{ color: HU.sub }}>
            Upload a DEXA scan to anchor body-fat, lean-mass, and fat-mass tracking.
          </p>
        )}
        </CollapsibleCategory>

        {/* ---------- CORRELATIONS & DAILY LOG ---------- */}
        <CollapsibleCategory name="Correlations & Daily Log">
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full border px-3 py-1 text-xs font-medium" style={{ borderColor: HU.hairline, color: HU.sub }}>
                {drinkNightCount} drink night{drinkNightCount === 1 ? "" : "s"} logged
              </span>
              {readinessAfterDrink != null && readinessSober != null && (
                <span
                  className="rounded-full border px-3 py-1 text-xs font-medium"
                  style={{
                    borderColor: readinessAfterDrink < readinessSober ? HU.out : HU.optimal,
                    color: readinessAfterDrink < readinessSober ? HU.out : HU.optimal,
                  }}
                >
                  Readiness after drinking: {readinessAfterDrink.toFixed(0)} vs {readinessSober.toFixed(0)} sober
                </span>
              )}
              {sleepAfterDrink != null && sleepSober != null && (
                <span className="rounded-full border px-3 py-1 text-xs font-medium" style={{ borderColor: HU.hairline, color: HU.sub }}>
                  Sleep score: {sleepAfterDrink.toFixed(0)} vs {sleepSober.toFixed(0)} sober
                </span>
              )}
            </div>
            {corrSeries.length >= 2 ? (
              <>
                <p className="mb-1 mt-4 text-xs font-semibold" style={{ color: HU.sub }}>
                  Readiness & sleep, last {corrSeries.length} days — red dots are mornings after
                  alcohol
                </p>
                <CorrelationChart data={corrSeries} />
              </>
            ) : (
              <p className="mt-3 text-xs" style={{ color: HU.faint }}>
                Connect Oura and log a few nights to see the overlay.
              </p>
            )}
            {recentLogs.length > 0 && (
              <div className="mt-4">
                <p className="mb-1 text-xs font-semibold" style={{ color: HU.sub }}>
                  Recent entries
                </p>
                <ul className="space-y-1 text-sm">
                  {recentLogs.map((l) => (
                    <li key={String(l.date)} className="flex items-baseline gap-2">
                      <span className="w-16 shrink-0 text-xs" style={{ color: HU.faint }}>
                        {fmtDay(String(l.date))}
                      </span>
                      <span style={{ color: HU.sub }}>
                        {l.drank_alcohol === true
                          ? `🍺 drank${l.drinks ? ` (${l.drinks})` : ""}`
                          : l.drank_alcohol === false
                            ? "no alcohol"
                            : "—"}
                        {l.notes ? ` · ${l.notes}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-3 text-xs" style={{ color: HU.faint }}>
              Log by voice: &ldquo;had three drinks last night&rdquo; or &ldquo;stayed sober this
              weekend&rdquo;.
            </p>
          </div>
        </CollapsibleCategory>

        {/* ---------- WORKOUTS ---------- */}
        <CollapsibleCategory name="Workouts">
        <div className="rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
          {recentWorkouts?.length ? (
            <ul className="space-y-1.5 text-sm">
              {recentWorkouts.map((w, i) => (
                <li key={i} className="flex items-baseline gap-2">
                  <span className="w-16 shrink-0 text-xs" style={{ color: HU.faint }}>
                    {fmtDay(String(w.date))}
                  </span>
                  <span className="font-medium">{w.type}</span>
                  {w.detail && (
                    <span className="truncate text-xs" style={{ color: HU.faint }}>
                      {w.detail}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs" style={{ color: HU.faint }}>
              Say &ldquo;hit push day&rdquo; after the gym.
            </p>
          )}
        </div>
        </CollapsibleCategory>
      </div>
    </AppShell>
  );
}
