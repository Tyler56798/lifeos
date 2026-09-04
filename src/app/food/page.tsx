import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { getShellData } from "@/lib/shell-data";
import { HU } from "@/lib/palette";
import { WaterButton } from "@/components/water-button";
import { CompoundManager } from "@/components/compound-manager";
import { todayET, type Compound as CompoundT } from "@/lib/supplements";
import { etHour } from "@/lib/water";
import { smolovState, smolovSurplusActive, type SmolovSettings } from "@/lib/gym";
import { SmolovSurplusToggle } from "@/components/smolov-panel";
import {
  MICRO_TARGETS,
  macroTargets,
  weekContextET,
  type NutrientTarget,
} from "@/lib/nutrition-targets";

export const dynamic = "force-dynamic";
export const metadata = { title: "Food, Supplements & Compounds — LifeOS" };

type FoodLog = {
  date: string;
  description: string;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  calories: number | null;
  micros: Record<string, number> | null;
};

function sumMicros(logs: FoodLog[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const log of logs) {
    for (const [k, v] of Object.entries(log.micros ?? {})) {
      if (Number.isFinite(Number(v))) totals[k] = (totals[k] ?? 0) + Number(v);
    }
  }
  return totals;
}

function fmtVal(v: number): string {
  return v >= 100 ? Math.round(v).toLocaleString() : Number(v.toFixed(1)).toString();
}

// One nutrient bar: fill vs target, optional week-pace tick, limit-aware color.
function NutrientBar({
  label,
  unit,
  value,
  target,
  kind,
  rda,
  note,
  paceFrac,
}: {
  label: string;
  unit: string;
  value: number;
  target: number;
  kind: "target" | "limit";
  rda?: string;
  note?: string;
  paceFrac?: number; // 0–1 position of the "should be here by now" tick
}) {
  const frac = target > 0 ? value / target : 0;
  // Anything logged shows at least a sliver — a 3% fill reads as "blank" otherwise
  const pct = value > 0 ? Math.max(Math.min(1, frac) * 100, 2.5) : 0;
  const met = kind === "limit" ? frac <= 1 : frac >= 1;
  const fill =
    kind === "limit" ? (frac > 1 ? HU.out : HU.optimal) : frac >= 1 ? HU.optimal : HU.accent;
  return (
    <div className="py-2" title={note ? `${note}${rda ? ` · standard: ${rda}` : ""}` : rda ? `standard: ${rda}` : undefined}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="truncate font-medium" style={{ color: HU.ink }}>
          {label}
          {kind === "limit" && (
            <span className="ml-1 text-[10px] uppercase tracking-wide" style={{ color: HU.faint }}>
              limit
            </span>
          )}
        </span>
        <span className="shrink-0 tabular-nums text-xs" style={{ color: met ? HU.optimal : HU.sub }}>
          {fmtVal(value)} / {fmtVal(target)} {unit}
          <span className="ml-1" style={{ color: HU.faint }}>
            · {Math.round(frac * 100)}%
          </span>
        </span>
      </div>
      <div className="relative mt-1 h-2 w-full overflow-hidden rounded-full" style={{ background: "#eef1f4" }}>
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: fill }} />
        {paceFrac != null && paceFrac > 0 && paceFrac < 1 && (
          <div
            className="absolute top-0 h-full w-0.5"
            style={{ left: `${paceFrac * 100}%`, background: HU.ink }}
          />
        )}
      </div>
    </div>
  );
}

export default async function FoodPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = todayET();
  const { monday, dayIndex } = weekContextET(today);

  const [
    { data: weekLogs },
    { data: weekMacros },
    { data: lastWeight },
    { data: compounds },
    { data: todayIntake },
    { data: waterSettings },
    { data: waterRows },
    shell,
  ] = await Promise.all([
    supabase
      .from("food_logs")
      .select("date, description, protein_g, carbs_g, fat_g, calories, micros")
      .gte("date", monday)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("macros")
      .select("date, protein_g, carbs_g, fat_g, calories")
      .gte("date", monday),
    supabase
      .from("health_metrics")
      .select("value")
      .eq("type", "weight")
      .order("date", { ascending: false })
      .limit(1),
    supabase.from("compounds").select("*").eq("active", true).order("category").order("name"),
    supabase.from("supplement_intake").select("compound_id").eq("date", today),
    supabase.from("user_settings").select("key, value").in("key", ["water_bottle_oz", "water_goal_oz", "smolov", "macro_targets"]),
    supabase.from("water_intake").select("amount_oz").eq("date", today),
    getShellData(supabase),
  ]);
  // Water history for the weekly / monthly averages
  const since30 = new Date(new Date(today + "T12:00:00").getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const { data: waterHistory } = await supabase
    .from("water_intake")
    .select("date, amount_oz")
    .gte("date", since30)
    .lte("date", today);

  // Smolov mode runs a bigger surplus: +400 kcal on the daily target —
  // unless the owner switched the surplus off without exiting the program.
  const smolovSettings = (waterSettings?.find((s) => s.key === "smolov")?.value ?? null) as SmolovSettings | null;
  const smolovRunning = smolovSettings ? smolovState(smolovSettings, today).phase === "running" : false;
  const surplusOn = smolovSurplusActive(smolovSettings, today);

  const logs = (weekLogs ?? []) as FoodLog[];
  const todayLogs = logs.filter((l) => l.date === today);
  const microsToday = sumMicros(todayLogs);
  const microsWeek = sumMicros(logs);

  const macroOverrides = (waterSettings?.find((s) => s.key === "macro_targets")?.value ?? null) as
    | import("@/lib/nutrition-targets").MacroOverrides
    | null;
  const baseT = macroTargets(lastWeight?.[0] ? Number(lastWeight[0].value) : null, macroOverrides);
  const macroT = surplusOn
    ? { ...baseT, calories: { ...baseT.calories, target: baseT.calories.target + 400 } }
    : baseT;
  const sumMacro = (rows: typeof weekMacros, key: "protein_g" | "carbs_g" | "fat_g" | "calories") =>
    (rows ?? []).reduce((s, r) => s + Number(r[key] ?? 0), 0);
  const todayMacroRow = (weekMacros ?? []).filter((m) => m.date === today);
  const daysLogged = new Set(logs.map((l) => l.date)).size;

  const macroEntries = (
    Object.entries(macroT) as [keyof typeof macroT, (typeof macroT)[keyof typeof macroT]][]
  ).map(([key, t]) => ({
    key,
    ...t,
    today: sumMacro(todayMacroRow, key as "protein_g"),
    week: sumMacro(weekMacros, key as "protein_g"),
  }));

  const microValue = (totals: Record<string, number>, t: NutrientTarget) => totals[t.key] ?? 0;
  const paceFrac = dayIndex / 7;

  // ---------- Supplements & compounds ----------
  const compoundList = (compounds ?? []) as CompoundT[];
  const takenToday = (todayIntake ?? []).map((i) => i.compound_id as string);

  // ---------- Water averages (per day, over the last 7 / 30 days) ----------
  const ozByDay = new Map<string, number>();
  for (const r of waterHistory ?? []) {
    const d = String(r.date);
    ozByDay.set(d, (ozByDay.get(d) ?? 0) + Number(r.amount_oz));
  }
  const dayOffset = (n: number) => new Date(new Date(today + "T12:00:00").getTime() - n * 86400000).toISOString().slice(0, 10);
  const avgOver = (days: number) => {
    let total = 0;
    for (let i = 1; i <= days; i++) total += ozByDay.get(dayOffset(i)) ?? 0; // completed days only
    return Math.round(total / days);
  };
  const avg7 = avgOver(7);
  const avg30 = avgOver(30);
  const weekTotals = [0, 1, 2, 3].map((w) => {
    let total = 0;
    for (let i = w * 7 + 1; i <= w * 7 + 7; i++) total += ozByDay.get(dayOffset(i)) ?? 0;
    return { label: w === 0 ? "last 7 days" : `${w + 1} wk ago`, avg: Math.round(total / 7) };
  });

  // ---------- Water ----------
  const waterSetting = (key: string) => {
    const n = Number(waterSettings?.find((s) => s.key === key)?.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const bottleOz = waterSetting("water_bottle_oz");
  const goalOz = waterSetting("water_goal_oz");
  const consumedOz = (waterRows ?? []).reduce((s, r) => s + Number(r.amount_oz), 0);
  const waterPaceFrac = Math.min(1, Math.max(0, (etHour() - 8) / 14));
  const expectedOz = goalOz ? Math.round(goalOz * waterPaceFrac) : null;
  const behindOz = expectedOz != null ? Math.max(0, expectedOz - consumedOz) : null;

  return (
    <AppShell active="food" chatMessages={shell.chatMessages} notifications={shell.notifications} smolovActive={shell.smolovActive} demoMode={shell.demoMode} role={shell.role}>
      <div className="mx-auto w-full max-w-5xl" style={{ color: HU.ink }}>
        <h1 className="text-4xl font-medium tracking-tight">Food, Supplements &amp; Compounds</h1>
        <p className="mt-2 text-xs font-semibold">
          The protocol (anabolic, supporting, supplements, focus), water, and every macro + micronutrient vs. targets — updated
          the moment you log
          {smolovRunning && (
            <span style={{ color: "#2d7f9d" }}>
              {" "}· ⚡ Smolov surplus {surplusOn ? "active: +400 kcal target" : "off — maintenance targets"}{" "}
              <SmolovSurplusToggle on={surplusOn} />
            </span>
          )}
        </p>

        {/* ---------- SUPPLEMENTS & COMPOUNDS ---------- */}
        <CompoundManager compounds={compoundList} takenToday={takenToday} today={today} canEdit={shell.role !== "demo"} />

        {/* ---------- WATER ---------- */}
        <section className="mt-5 rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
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
          <div className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t pt-3 text-xs" style={{ borderColor: HU.hairline }}>
            <span style={{ color: HU.sub }}>
              Average per day · last 7 days{" "}
              <strong style={{ color: HU.ink }}>{avg7} oz</strong>
              {goalOz ? ` (${Math.round((avg7 / goalOz) * 100)}% of goal)` : ""}
            </span>
            <span style={{ color: HU.sub }}>
              last 30 days <strong style={{ color: HU.ink }}>{avg30} oz</strong>
              {goalOz ? ` (${Math.round((avg30 / goalOz) * 100)}% of goal)` : ""}
            </span>
            <span className="flex gap-2" style={{ color: HU.faint }}>
              {weekTotals.map((w) => (
                <span key={w.label}>
                  {w.label}: {w.avg}
                </span>
              ))}
            </span>
          </div>
        </section>

        {/* ---------- TODAY ---------- */}
        <section className="mt-5 rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
          <div className="mb-1 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Today</h2>
            <span className="text-xs" style={{ color: HU.faint }}>
              {todayLogs.length} meal{todayLogs.length === 1 ? "" : "s"} logged
            </span>
          </div>
          <div className="grid gap-x-8 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1 mt-2 text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
                Macros
              </p>
              {macroEntries.map((m) => (
                <NutrientBar
                  key={m.key}
                  label={m.label}
                  unit={m.unit}
                  value={m.today}
                  target={m.target}
                  kind="target"
                />
              ))}
              <p className="mb-1 mt-4 text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
                Logged today
              </p>
              {todayLogs.length ? (
                <ul className="space-y-1">
                  {todayLogs.map((l, i) => (
                    <li key={i} className="flex items-baseline gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate" style={{ color: HU.sub }}>
                        {l.description}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums" style={{ color: HU.faint }}>
                        {Math.round(Number(l.protein_g ?? 0))}p / {Math.round(Number(l.carbs_g ?? 0))}c /{" "}
                        {Math.round(Number(l.fat_g ?? 0))}f · {Math.round(Number(l.calories ?? 0))} cal
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs" style={{ color: HU.sub }}>
                  Nothing yet — dictate what you ate and the macros + micros are estimated.
                </p>
              )}
            </div>
            <div className="min-w-0">
              <p className="mb-1 mt-2 text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
                Micronutrients
              </p>
              {MICRO_TARGETS.map((t) => (
                <NutrientBar
                  key={t.key}
                  label={t.label}
                  unit={t.unit}
                  value={microValue(microsToday, t)}
                  target={t.target}
                  kind={t.kind}
                  rda={t.rda}
                  note={t.note}
                />
              ))}
            </div>
          </div>
        </section>

        {/* ---------- THIS WEEK ---------- */}
        <section className="mt-5 rounded-xl p-5" style={{ border: `1px solid ${HU.hairline}` }}>
          <div className="mb-1 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">This week</h2>
            <span className="text-xs" style={{ color: HU.faint }}>
              since Mon {monday.slice(5)} · day {dayIndex}/7 · {daysLogged} day{daysLogged === 1 ? "" : "s"} logged
            </span>
          </div>
          <p className="mb-2 text-xs" style={{ color: HU.sub }}>
            Bars fill toward the full-week total (daily target × 7); the tick marks where an
            on-pace week would be right now.
          </p>
          <div className="grid gap-x-8 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-1 mt-2 text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
                Macros
              </p>
              {macroEntries.map((m) => (
                <NutrientBar
                  key={m.key}
                  label={m.label}
                  unit={m.unit}
                  value={m.week}
                  target={m.target * 7}
                  kind="target"
                  paceFrac={paceFrac}
                />
              ))}
            </div>
            <div className="min-w-0">
              <p className="mb-1 mt-2 text-[11px] uppercase tracking-wider" style={{ color: HU.faint }}>
                Micronutrients
              </p>
              {MICRO_TARGETS.map((t) => (
                <NutrientBar
                  key={t.key}
                  label={t.label}
                  unit={t.unit}
                  value={microValue(microsWeek, t)}
                  target={t.target * 7}
                  kind={t.kind}
                  rda={t.rda}
                  note={t.note}
                  paceFrac={paceFrac}
                />
              ))}
            </div>
          </div>
        </section>

        <p className="mt-4 text-xs" style={{ color: HU.faint }}>
          Targets are optimal-intake estimates for an active adult male (hover a bar for the
          standard RDA and the reasoning) — higher than the FDA floor on most nutrients, capped
          where excess is the real risk (sodium, iron, selenium). Micro values are Claude&apos;s
          estimates from your dictated meals. Personal tool, not medical advice.
        </p>
      </div>
    </AppShell>
  );
}
