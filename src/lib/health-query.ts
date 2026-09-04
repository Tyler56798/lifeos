import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// On-demand health data for the chat assistant (owner + coach): the FULL
// record, not a recent slice. The prompt carries an index of what exists; the
// model calls query_health_data for anything it wants to look at or compare.
export type HealthQueryKind =
  | "oura"
  | "vitals"
  | "labs"
  | "dexa"
  | "food"
  | "water"
  | "workouts"
  | "lifts"
  | "supplements"
  | "daily_log";

export type HealthQueryInput = {
  kind: HealthQueryKind;
  from?: string; // YYYY-MM-DD
  to?: string;
  type?: string; // vitals: weight | blood_pressure_sys_left | ...
  panel_dates?: string[]; // labs: which panels; omit = all
  markers?: string[]; // labs: filter marker names (substring, case-insensitive)
};

const MAX_CHARS = 60000;

function iso(d: unknown) {
  return d == null ? null : String(d).slice(0, 10);
}

export async function queryHealth(admin: SupabaseClient, userId: string, q: HealthQueryInput): Promise<string> {
  const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : null;
  const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : null;
  const ranged = <T>(b: T): T => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let x: any = b;
    if (from) x = x.gte("date", from);
    if (to) x = x.lte("date", to);
    return x as T;
  };
  let out: unknown;

  switch (q.kind) {
    case "oura": {
      const { data } = await ranged(
        admin.from("oura_daily").select("date, readiness, sleep_score, hrv, resting_hr, total_sleep_hours").eq("user_id", userId).order("date")
      ).limit(5000);
      const rows = data ?? [];
      const avg = (k: "readiness" | "sleep_score" | "hrv" | "resting_hr" | "total_sleep_hours") => {
        const v = rows.map((r) => Number(r[k])).filter((n) => Number.isFinite(n) && n > 0);
        return v.length ? Number((v.reduce((s, n) => s + n, 0) / v.length).toFixed(1)) : null;
      };
      out = {
        nights: rows.length,
        range: rows.length ? [rows[0].date, rows[rows.length - 1].date] : null,
        averages: { readiness: avg("readiness"), sleep_score: avg("sleep_score"), hrv: avg("hrv"), resting_hr: avg("resting_hr"), total_sleep_hours: avg("total_sleep_hours") },
        rows: rows.map((r) => [r.date, r.readiness, r.sleep_score, r.hrv, r.resting_hr, r.total_sleep_hours]),
        columns: ["date", "readiness", "sleep_score", "hrv", "resting_hr", "total_sleep_hours"],
      };
      break;
    }
    case "vitals": {
      let b = admin.from("health_metrics").select("date, type, value, unit, created_at").eq("user_id", userId).order("date").order("created_at");
      if (q.type) b = b.eq("type", q.type);
      const { data } = await ranged(b).limit(5000);
      out = { rows: (data ?? []).map((r) => [r.date, r.type, Number(r.value), r.unit, r.created_at]), columns: ["date", "type", "value", "unit", "logged_at"] };
      break;
    }
    case "labs": {
      const { data } = await admin
        .from("blood_panels")
        .select("date, note, extracted_json, created_at")
        .eq("user_id", userId)
        .order("date", { ascending: true, nullsFirst: true });
      let panels = (data ?? []).map((p) => ({
        date: iso(p.date),
        note: p.note ?? null,
        uploaded_at: p.created_at,
        markers: (((p.extracted_json ?? {}) as { markers?: { name?: string; value?: unknown; unit?: string; ref_range?: string; flag?: string }[] }).markers ?? []).map((m) => ({
          name: String(m.name ?? ""),
          value: m.value ?? null,
          unit: m.unit ?? null,
          ref: m.ref_range ?? null,
          flag: m.flag ?? null,
        })),
      }));
      if (q.panel_dates?.length) {
        const want = new Set(q.panel_dates.map((d) => d.slice(0, 10)));
        panels = panels.filter((p) => p.date && want.has(p.date));
      }
      const filters = (q.markers ?? []).map((m) => m.toLowerCase()).filter(Boolean);
      if (filters.length) {
        panels = panels.map((p) => ({ ...p, markers: p.markers.filter((m) => filters.some((f) => m.name.toLowerCase().includes(f))) }));
      }
      // Side-by-side: marker → { date: "value flag" } across the selected panels.
      const compare: Record<string, Record<string, string>> = {};
      for (const p of panels) {
        for (const m of p.markers) {
          const key = `${m.name}${m.unit ? ` (${m.unit})` : ""}`;
          compare[key] ??= {};
          compare[key][p.date ?? "undated"] = `${m.value ?? ""}${m.flag ? ` ${String(m.flag).toUpperCase()}` : ""}`;
        }
      }
      out = {
        panels_on_file: (data ?? []).map((p) => ({ date: iso(p.date), note: p.note ?? null, uploaded_at: p.created_at, markers: (((p.extracted_json ?? {}) as { markers?: unknown[] }).markers ?? []).length })),
        selected: panels.map((p) => ({ date: p.date, note: p.note, uploaded_at: p.uploaded_at, marker_count: p.markers.length })),
        compare_by_marker: compare,
        legend: "compare_by_marker[marker][panel_date] = value [HIGH|LOW]; ref ranges in panels[].markers[].ref",
        panels: panels.map((p) => ({ date: p.date, markers: p.markers.map((m) => [m.name, m.value, m.unit, m.ref, m.flag]) })),
      };
      break;
    }
    case "dexa": {
      const { data } = await admin.from("dexa_scans").select("date, body_fat_pct, lean_mass_lb, fat_mass_lb, note, created_at").eq("user_id", userId).order("date");
      out = { scans: data ?? [] };
      break;
    }
    case "food": {
      const dflt = from ? null : new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
      let logs = admin.from("food_logs").select("date, description, calories, protein_g, carbs_g, fat_g, micros").eq("user_id", userId).order("date").order("created_at");
      let macros = admin.from("macros").select("date, calories, protein_g, carbs_g, fat_g").eq("user_id", userId).order("date");
      if (dflt) {
        logs = logs.gte("date", dflt);
        macros = macros.gte("date", dflt);
      }
      const [{ data: l }, { data: m }] = await Promise.all([ranged(logs).limit(3000), ranged(macros).limit(3000)]);
      out = { daily_macros: m ?? [], meals: (l ?? []).map((r) => [r.date, r.description, r.calories, r.protein_g, r.carbs_g, r.fat_g]), meal_columns: ["date", "description", "kcal", "p", "c", "f"] };
      break;
    }
    case "water": {
      const dflt = from ? null : new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      let b = admin.from("water_intake").select("date, amount_oz").eq("user_id", userId).order("date");
      if (dflt) b = b.gte("date", dflt);
      const { data } = await ranged(b).limit(5000);
      const byDay = new Map<string, number>();
      for (const r of data ?? []) byDay.set(String(r.date), (byDay.get(String(r.date)) ?? 0) + Number(r.amount_oz));
      out = { daily_oz: [...byDay.entries()].map(([d, oz]) => [d, Math.round(oz)]) };
      break;
    }
    case "workouts": {
      const { data } = await ranged(admin.from("workouts").select("date, type, detail").eq("user_id", userId).order("date")).limit(2000);
      out = { workouts: data ?? [] };
      break;
    }
    case "lifts": {
      const dflt = from ? null : new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      let b = admin.from("gym_sets").select("date, set_number, weight, reps, gym_exercises(name, muscle_group)").eq("user_id", userId).order("date").order("set_number");
      if (dflt) b = b.gte("date", dflt);
      const { data } = await ranged(b).limit(5000);
      out = {
        sets: (data ?? []).map((s) => {
          const ex = (s as { gym_exercises?: { name?: string; muscle_group?: string } | { name?: string; muscle_group?: string }[] }).gym_exercises;
          const e = Array.isArray(ex) ? ex[0] : ex;
          return [s.date, e?.name ?? "?", e?.muscle_group ?? "", s.set_number, Number(s.weight), s.reps];
        }),
        columns: ["date", "exercise", "muscle_group", "set", "weight_lb", "reps"],
      };
      break;
    }
    case "supplements": {
      const dflt = from ? null : new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      let b = admin.from("supplement_intake").select("date, dose, unit, created_at, compounds(name, category)").eq("user_id", userId).order("date");
      if (dflt) b = b.gte("date", dflt);
      const [{ data }, { data: stack }] = await Promise.all([
        ranged(b).limit(5000),
        admin.from("compounds").select("name, category, dose, unit, timing, instructions, schedule, cycle_weeks_on, cycle_weeks_off, cycle_started, active, created_at").eq("user_id", userId).order("category").order("name"),
      ]);
      out = {
        protocol: stack ?? [],
        intake: (data ?? []).map((r) => {
          const c = (r as { compounds?: { name?: string; category?: string } | { name?: string; category?: string }[] }).compounds;
          const cc = Array.isArray(c) ? c[0] : c;
          return [r.date, cc?.name ?? "?", cc?.category ?? "", r.dose, r.unit, r.created_at];
        }),
        intake_columns: ["date", "compound", "category", "dose", "unit", "logged_at"],
      };
      break;
    }
    case "daily_log": {
      const { data } = await ranged(admin.from("daily_log").select("date, drank_alcohol, drinks, notes").eq("user_id", userId).order("date")).limit(2000);
      out = { days: data ?? [] };
      break;
    }
    default:
      return JSON.stringify({ error: `kind must be one of oura, vitals, labs, dexa, food, water, workouts, lifts, supplements, daily_log` });
  }

  let text = JSON.stringify(out);
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS) + `…" ,"truncated":true,"hint":"narrow with from/to, type, panel_dates or markers"}`;
  }
  return text;
}

// One-paragraph inventory for the system prompt: what exists and its span.
export async function healthIndex(admin: SupabaseClient, userId: string): Promise<string> {
  const span = async (table: string) => {
    const [{ data: first }, { data: last }, { count }] = await Promise.all([
      admin.from(table).select("date").eq("user_id", userId).not("date", "is", null).order("date", { ascending: true }).limit(1),
      admin.from(table).select("date").eq("user_id", userId).not("date", "is", null).order("date", { ascending: false }).limit(1),
      admin.from(table).select("id", { count: "exact", head: true }).eq("user_id", userId),
    ]);
    return count ? `${count} rows, ${iso(first?.[0]?.date)} → ${iso(last?.[0]?.date)}` : "none";
  };
  const [oura, vitals, dexa, food, water, workouts, lifts, intake, daily] = await Promise.all([
    span("oura_daily"),
    span("health_metrics"),
    span("dexa_scans"),
    span("food_logs"),
    span("water_intake"),
    span("workouts"),
    span("gym_sets"),
    span("supplement_intake"),
    span("daily_log"),
  ]);
  const { data: panels } = await admin.from("blood_panels").select("date, note, extracted_json").eq("user_id", userId).order("date", { ascending: true, nullsFirst: true });
  const panelList = (panels ?? [])
    .map((p) => `${iso(p.date) ?? "undated"}${p.note ? ` (${p.note})` : ""} · ${(((p.extracted_json ?? {}) as { markers?: unknown[] }).markers ?? []).length} markers`)
    .join("; ");
  return [
    `Blood panels on file (${panels?.length ?? 0}): ${panelList || "none"}`,
    `Oura nights: ${oura}`,
    `Vitals (health_metrics): ${vitals}`,
    `DEXA scans: ${dexa}`,
    `Food logs: ${food} · Water logs: ${water}`,
    `Workouts: ${workouts} · Gym sets: ${lifts}`,
    `Supplement intake: ${intake} · Daily log: ${daily}`,
  ].join("\n");
}
