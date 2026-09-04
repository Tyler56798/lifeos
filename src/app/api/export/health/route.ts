import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// One-click raw export of the owner's health data (owner or coach).
// GET /api/export/health?scope=all|vitals|labs|nutrition|training
// Plain text, CSV sections, shorthand headers — meant to be pasted or read,
// not styled. Attachment so the browser saves a file.
export const maxDuration = 60;

type Section = { title: string; table: string; columns?: string[]; where?: (q: Query) => Query; order: string; days?: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

const SECTIONS: Record<string, Section[]> = {
  vitals: [
    { title: "VITALS (health_metrics)", table: "health_metrics", columns: ["date", "type", "value", "unit"], order: "date" },
    {
      title: "OURA (daily)",
      table: "oura_daily",
      columns: ["date", "readiness", "sleep_score", "hrv", "resting_hr", "total_sleep_hours"],
      order: "date",
    },
    { title: "DAILY LOG (alcohol / notes)", table: "daily_log", columns: ["date", "drank_alcohol", "drinks", "notes"], order: "date" },
  ],
  labs: [
    { title: "DEXA SCANS", table: "dexa_scans", columns: ["date", "body_fat_pct", "lean_mass_lb", "fat_mass_lb", "note"], order: "date" },
    { title: "BLOOD PANELS (one row per marker)", table: "blood_panels", order: "date" },
  ],
  nutrition: [
    { title: "MACROS (daily totals)", table: "macros", columns: ["date", "calories", "protein_g", "carbs_g", "fat_g"], order: "date" },
    { title: "FOOD LOG", table: "food_logs", columns: ["date", "description", "calories", "protein_g", "carbs_g", "fat_g"], order: "date", days: 120 },
    { title: "WATER (each log)", table: "water_intake", columns: ["date", "amount_oz", "label"], order: "date", days: 120 },
    { title: "PROTOCOL (active compounds)", table: "compounds", columns: ["category", "name", "dose", "unit", "timing", "schedule", "cycle_weeks_on", "cycle_weeks_off", "cycle_started", "instructions", "notes"], order: "category", where: (q) => q.eq("active", true) },
    { title: "SUPPLEMENT INTAKE (last 120 days)", table: "supplement_intake", columns: ["date", "compound_id", "dose", "unit"], order: "date", days: 120 },
  ],
  training: [
    { title: "WORKOUTS", table: "workouts", columns: ["date", "type", "detail"], order: "date" },
    { title: "GYM SESSIONS", table: "gym_sessions", order: "date", days: 180 },
    { title: "GYM SETS (last 180 days)", table: "gym_sets", order: "date", days: 180 },
  ],
};

function csvCell(v: unknown): string {
  if (v == null) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: Request) {
  const actor = await getHealthActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") ?? "all";
  const keys = scope === "all" ? Object.keys(SECTIONS) : SECTIONS[scope] ? [scope] : null;
  if (!keys) return NextResponse.json({ error: "scope must be all|vitals|labs|nutrition|training" }, { status: 400 });

  const admin = createAdminClient();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const out: string[] = [
    `LIFEOS HEALTH EXPORT · ${today} · scope=${scope} · exported by ${actor.role}`,
    "Shorthand: dates YYYY-MM-DD (America/New_York); weights lb; BP mmHg; sleep hours; water oz.",
    "",
  ];

  // compound names for intake rows
  const { data: compoundRows } = await admin.from("compounds").select("id, name").eq("user_id", actor.id);
  const compoundName = new Map((compoundRows ?? []).map((c) => [c.id, c.name]));

  for (const key of keys) {
    for (const s of SECTIONS[key]) {
      let q: Query = admin.from(s.table).select("*").eq("user_id", actor.id).order(s.order, { ascending: true });
      if (s.days) {
        const since = new Date(Date.now() - s.days * 86400000).toISOString().slice(0, 10);
        q = q.gte("date", since);
      }
      if (s.where) q = s.where(q);
      const { data, error } = await q.limit(20000);
      out.push(`## ${s.title}${error ? ` (error: ${error.message})` : ` · ${data?.length ?? 0} rows`}`);
      const rows = (data ?? []) as Record<string, unknown>[];

      if (s.table === "blood_panels") {
        out.push("date,marker,value,unit,ref_range,flag,panel_note");
        for (const p of rows) {
          const ex = (p.extracted_json ?? {}) as { markers?: { name?: string; value?: unknown; unit?: string; ref_range?: string; flag?: string }[] };
          for (const m of ex.markers ?? []) {
            out.push([p.date, m.name, m.value, m.unit, m.ref_range, m.flag, p.note].map(csvCell).join(","));
          }
        }
        out.push("");
        continue;
      }

      const cols = s.columns ?? Object.keys(rows[0] ?? {}).filter((c) => !["id", "user_id", "created_at"].includes(c));
      out.push(cols.map((c) => (c === "compound_id" ? "compound" : c)).join(","));
      for (const r of rows) {
        out.push(
          cols
            .map((c) => (c === "compound_id" ? compoundName.get(String(r[c])) ?? r[c] : r[c]))
            .map(csvCell)
            .join(",")
        );
      }
      out.push("");
    }
  }

  const body = out.join("\n");
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="lifeos-health-${scope}-${today}.txt"`,
      "Cache-Control": "no-store",
    },
  });
}
