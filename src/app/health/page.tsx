import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { canonicalizeMarker } from "@/lib/markers";
import { HealthUpload } from "@/components/health-upload";
import { DexaRow } from "@/components/dexa-row";
import { PanelRow } from "@/components/panel-row";
import { NutritionReportButton } from "@/components/nutrition-report-button";
import { OuraBackfillButton } from "@/components/oura-backfill-button";
import {
  CollapsibleCategory,
  ColumnHeads,
  MetricRow,
  ExpandDetail,
  HU,
  type RowStatus,
} from "@/components/health-ui";
import { LightTrend } from "@/components/light-trend";
import { TakeButton } from "@/components/take-button";
import { WaterButton } from "@/components/water-button";
import { cycleStatus, dueOn, todayET, type Compound as CompoundT } from "@/lib/supplements";
import { etHour } from "@/lib/water";

export const dynamic = "force-dynamic";
export const metadata = { title: "Health Data — LifeOS" };

function fmtDay(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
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
    { data: macros },
    { data: oura },
    { data: ouraToken },
    { data: dexas },
    { data: panels },
    { data: recentWorkouts },
    { data: reports },
    { data: compounds },
    { data: todayIntake },
    { data: waterSettings },
    { data: waterRows },
  ] = await Promise.all([
    supabase.from("health_metrics").select("date, value").eq("type", "weight").order("date").limit(730),
    supabase.from("health_metrics").select("type, value, unit, date").order("date", { ascending: false }).limit(40),
    supabase.from("macros").select("date, protein_g, carbs_g, fat_g, calories").order("date", { ascending: false }).limit(7),
    supabase.from("oura_daily").select("date, readiness, sleep_score, hrv, resting_hr, total_sleep_hours").order("date").limit(4000),
    supabase.from("oura_tokens").select("user_id").maybeSingle(),
    supabase.from("dexa_scans").select("id, date, body_fat_pct, lean_mass_lb, fat_mass_lb, note").order("date"),
    supabase.from("blood_panels").select("id, date, note, extracted_json, created_at").order("date", { ascending: false, nullsFirst: false }),
    supabase.from("workouts").select("date, type, detail").order("date", { ascending: false }).limit(7),
    supabase.from("weekly_reports").select("week_start, content").order("week_start", { ascending: false }).limit(1),
    supabase.from("compounds").select("*").eq("active", true).order("kind").order("name"),
    supabase
      .from("supplement_intake")
      .select("compound_id")
      .eq("date", new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })),
    supabase.from("user_settings").select("key, value").in("key", ["water_bottle_oz", "water_goal_oz"]),
    supabase
      .from("water_intake")
      .select("amount_oz")
      .eq("date", new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })),
  ]);

  // ---------- Vitals ----------
  const weightRows = (weights ?? []).map((w) => ({ date: String(w.date), value: Number(w.value) }));
  const latestWeight = weightRows[weightRows.length - 1] ?? null;
  const weightAgo = weightRows.filter(
    (w) => new Date(w.date).getTime() < Date.now() - 30 * 86400000
  );
  const weight30 = weightAgo[weightAgo.length - 1] ?? null;
  const weightDelta = latestWeight && weight30 ? latestWeight.value - weight30.value : null;

  const latestOf = (type: string) => latestMetrics?.find((m) => m.type === type);
  const bpSys = latestOf("blood_pressure_sys");
  const bpDia = latestOf("blood_pressure_dia");
  const manualRhr = latestOf("resting_hr");

  // ---------- Oura ----------
  const ouraRows = oura ?? [];
  const lastOura = ouraRows[ouraRows.length - 1];
  const ouraConnected = !!ouraToken;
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

  const asOf = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  // ---------- DEXA ----------
  const dexaList = (dexas ?? []).filter((d) => d.date && d.body_fat_pct != null);
  const latestDexa = dexaList[dexaList.length - 1];
  const bfEstimates: { date: string; value: number; note: string | null }[] = [];
  if (latestDexa?.lean_mass_lb) {
    for (const w of weightRows) {
      const anchor = [...dexaList].reverse().find((d) => String(d.date) <= w.date);
      if (!anchor?.lean_mass_lb) continue;
      const exact = dexaList.find((d) => String(d.date) === w.date);
      bfEstimates.push({
        date: fmtDay(w.date),
        value: Number((((w.value - Number(anchor.lean_mass_lb)) / w.value) * 100).toFixed(1)),
        note: exact?.note ?? null,
      });
    }
  }

  const latestReport = reports?.[0];
  const shell = await getShellData(supabase);

  // ---------- Supplements & compounds ----------
  const today = todayET();
  const compoundList = (compounds ?? []) as CompoundT[];
  const takenToday = new Set((todayIntake ?? []).map((i) => i.compound_id));
  const dueToday = compoundList.filter((c) => dueOn(c, today));
  const offToday = compoundList.filter((c) => c.active && !dueOn(c, today));

  // ---------- Water ----------
  const waterSetting = (key: string) => {
    const n = Number(waterSettings?.find((s) => s.key === key)?.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const bottleOz = waterSetting("water_bottle_oz");
  const goalOz = waterSetting("water_goal_oz");
  const consumedOz = (waterRows ?? []).reduce((s, r) => s + Number(r.amount_oz), 0);
  const paceFrac = Math.min(1, Math.max(0, (etHour() - 8) / 14));
  const expectedOz = goalOz ? Math.round(goalOz * paceFrac) : null;
  const behindOz = expectedOz != null ? Math.max(0, expectedOz - consumedOz) : null;

  return (
    <AppShell active="health" chatMessages={shell.chatMessages} notifications={shell.notifications}>
      <div className="mx-auto w-full max-w-5xl" style={{ color: HU.ink }}>
        <h1 className="text-4xl font-medium tracking-tight" style={{ color: HU.ink }}>
          Health Data{" "}
          <span
            className="inline-block -translate-y-1 rounded-full border px-2 text-xl"
            style={{ borderColor: HU.accent, color: HU.accent }}
          >
            +
          </span>
        </h1>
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

        {/* ---------- SUPPLEMENTS & COMPOUNDS ---------- */}
        <div id="supplements" />
        <CollapsibleCategory name="Supplements & Compounds">
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
            <p className="mb-3 text-sm font-semibold" style={{ color: HU.ink }}>
              Take today{" "}
              <span style={{ color: HU.faint }}>
                ({dueToday.filter((c) => takenToday.has(c.id)).length}/{dueToday.length} done)
              </span>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {dueToday.map((c) => {
                const cyc = cycleStatus(c, today);
                return (
                  <div
                    key={c.id}
                    className="flex items-center gap-3 rounded-lg px-3 py-2"
                    style={{
                      border: `1px solid ${HU.hairline}`,
                      opacity: takenToday.has(c.id) ? 0.65 : 1,
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" style={{ color: HU.ink }}>
                        {c.name}
                      </p>
                      <p className="text-xs" style={{ color: HU.sub }}>
                        {c.dose != null && `${c.dose} ${c.unit ?? ""}`}
                        {c.timing && ` · ${c.timing}`}
                        {c.schedule === "weekdays" && " · weekdays"}
                        {cyc.phase === "on" && c.cycle_weeks_on && (
                          <> · {c.cycle_weeks_on}w on / {c.cycle_weeks_off}w off</>
                        )}
                      </p>
                      {cyc.phase === "on" && cyc.breakInDays != null && (
                        <p className="mt-0.5 text-xs font-medium" style={{ color: "#b8763a" }}>
                          ⚠ tolerance break starts in {cyc.breakInDays} day{cyc.breakInDays === 1 ? "" : "s"}
                        </p>
                      )}
                    </div>
                    <TakeButton compoundId={c.id} taken={takenToday.has(c.id)} />
                  </div>
                );
              })}
            </div>
            {offToday.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-xs font-semibold" style={{ color: HU.faint }}>
                  Not today
                </p>
                <div className="flex flex-wrap gap-2">
                  {offToday.map((c) => {
                    const cyc = cycleStatus(c, today);
                    return (
                      <span
                        key={c.id}
                        className="rounded-full px-3 py-1 text-xs"
                        style={{ background: "#f4f5f6", color: HU.sub }}
                      >
                        {c.name}
                        {cyc.phase === "off"
                          ? ` — off cycle, resumes ${cyc.resumesOn}`
                          : c.schedule === "weekdays"
                            ? " — weekdays only"
                            : ""}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
            <p className="mt-3 text-xs" style={{ color: HU.faint }}>
              Voice works too: &ldquo;took bromantane and my ibutamoren&rdquo;. Personal logging
              tool — not medical advice.
            </p>
          </div>

          {/* Hydration */}
          <div className="mt-4 rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold" style={{ color: HU.ink }}>
                Water{" "}
                <span style={{ color: HU.faint }}>
                  {goalOz ? `${consumedOz}/${goalOz} oz` : `${consumedOz} oz today`}
                  {bottleOz && goalOz
                    ? ` · ${Math.max(0, Math.ceil((goalOz - consumedOz) / bottleOz))} bottles left`
                    : ""}
                </span>
              </p>
              <WaterButton bottleOz={bottleOz} canUndo={(waterRows?.length ?? 0) > 0} />
            </div>
            {goalOz ? (
              <>
                <div className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full" style={{ background: "#eef1f4" }}>
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, (consumedOz / goalOz) * 100)}%`,
                      background: "#2f6fb3",
                    }}
                  />
                  {expectedOz != null && expectedOz > 0 && (
                    <div
                      className="absolute top-0 h-full w-0.5"
                      style={{ left: `${Math.min(100, (expectedOz / goalOz) * 100)}%`, background: HU.ink }}
                      title={`Pace: ${expectedOz} oz by now`}
                    />
                  )}
                </div>
                <p className="mt-2 text-xs" style={{ color: behindOz && bottleOz && behindOz > bottleOz ? "#b8763a" : HU.sub }}>
                  {behindOz && behindOz > 0
                    ? `${behindOz} oz behind an even 8am–10pm pace`
                    : consumedOz >= goalOz
                      ? "Goal hit — nice."
                      : "On pace."}{" "}
                  Say &ldquo;finished a bottle&rdquo; in chat or tap the button.
                </p>
              </>
            ) : (
              <p className="mt-2 text-xs" style={{ color: HU.sub }}>
                Tell chat your bottle size and daily goal (&ldquo;my bottle is 32 oz, I want a
                gallon a day&rdquo;) to start tracking.
              </p>
            )}
          </div>
        </CollapsibleCategory>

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
          {bpSys && bpDia && (
            <MetricRow
              name="Blood Pressure"
              value={`${Number(bpSys.value)}/${Number(bpDia.value)}`}
              unit="mmHg"
              status={Number(bpSys.value) <= 120 && Number(bpDia.value) <= 80 ? "optimal" : "out"}
              range={{ min: 90, max: 120, value: Number(bpSys.value) }}
              rangeText="90 – 120 mmHg"
            >
              <ExpandDetail
                status={Number(bpSys.value) <= 120 && Number(bpDia.value) <= 80 ? "optimal" : "out"}
                statusLabel={Number(bpSys.value) <= 120 && Number(bpDia.value) <= 80 ? "Optimal" : "Elevated"}
                value={`${Number(bpSys.value)}/${Number(bpDia.value)}`}
                unit="mmHg"
                lastUpdated={fmtLong(String(bpSys.date))}
                rangeText="≤ 120 / ≤ 80 mmHg"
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
            ouraConnected ? (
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
            <ColumnHeads />
            <div style={{ borderBottom: `1px solid ${HU.hairline}` }}>
              {(
                [
                  { key: "readiness", name: "Readiness", unit: "", range: { min: 40, max: 100 }, text: "70 – 100" },
                  { key: "sleep_score", name: "Sleep Score", unit: "", range: { min: 40, max: 100 }, text: "70 – 100" },
                  { key: "hrv", name: "HRV", unit: "ms", range: null, text: "your baseline" },
                  { key: "resting_hr", name: "Resting HR (sleep)", unit: "bpm", range: { min: 40, max: 80 }, text: "40 – 80 bpm" },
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
                spark={bfEstimates.slice(-20).map((p) => p.value)}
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
                      : "Estimated daily from weigh-ins between scans (lean mass held constant)."
                  }
                  trend={bfEstimates.length >= 2 ? <LightTrend data={bfEstimates} label="Body fat" unit="%" /> : null}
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
                            date: fmtDay(String(d.date)),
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
                            date: fmtDay(String(d.date)),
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

        {/* ---------- NUTRITION ---------- */}
        <CollapsibleCategory name="Nutrition" action={<NutritionReportButton />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
            <p className="mb-3 text-sm font-semibold">Macros · last 7 days</p>
            {macros?.length ? (
              <ul className="space-y-1.5 text-sm">
                {macros.map((m) => (
                  <li key={String(m.date)} className="flex items-baseline gap-2">
                    <span className="w-16 shrink-0 text-xs" style={{ color: HU.faint }}>
                      {fmtDay(String(m.date))}
                    </span>
                    <span>
                      {m.protein_g ?? "—"}p · {m.carbs_g ?? "—"}c · {m.fat_g ?? "—"}f
                    </span>
                    <span className="ml-auto text-xs" style={{ color: HU.faint }}>
                      {m.calories ?? "—"} cal
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs" style={{ color: HU.faint }}>
                Dictate what you eat — &ldquo;300g potatoes and two eggs&rdquo; — macros and micros
                are estimated per meal.
              </p>
            )}
          </div>
          <div className="rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
            <p className="mb-3 text-sm font-semibold">
              Weekly report
              {latestReport && (
                <span className="ml-2 text-xs font-normal" style={{ color: HU.faint }}>
                  week of {String(latestReport.week_start)}
                </span>
              )}
            </p>
            {latestReport ? (
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed" style={{ color: "#3c4043" }}>
                {latestReport.content}
              </p>
            ) : (
              <p className="text-xs" style={{ color: HU.faint }}>
                Generated every Sunday night from the week&apos;s food logs: micronutrient status
                plus what to keep, reduce, and add.
              </p>
            )}
          </div>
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
