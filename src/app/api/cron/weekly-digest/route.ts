import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPush } from "@/lib/push";
import { todayET } from "@/lib/supplements";
import { macroTargets, type MacroOverrides } from "@/lib/nutrition-targets";
import { smolovSurplusActive, type SmolovSettings } from "@/lib/gym";

export const maxDuration = 60;

type Admin = ReturnType<typeof createAdminClient>;

// Five numbers, zero prose-generation: the accountability mirror for the week.
async function digestForUser(admin: Admin, userId: string) {
  const today = todayET(); // runs Sunday evening — today is the week's last day
  const monday = (() => {
    const d = new Date(today + "T12:00:00");
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  })();

  const [
    { data: sets },
    { data: macros },
    { data: water },
    { data: waterGoal },
    { data: commitments },
    { data: drinks },
    { data: income },
    { data: lastWeight },
    { data: overridesRow },
    { data: smolovRow },
  ] = await Promise.all([
    admin.from("gym_sets").select("date").eq("user_id", userId).gte("date", monday),
    admin.from("macros").select("date, calories, protein_g").eq("user_id", userId).gte("date", monday),
    admin.from("water_intake").select("date, amount_oz").eq("user_id", userId).gte("date", monday),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "water_goal_oz").maybeSingle(),
    admin
      .from("task_commitments")
      .select("status")
      .eq("user_id", userId)
      .in("status", ["kept", "missed"])
      .gte("resolved_at", monday + "T00:00:00"),
    admin.from("daily_log").select("date").eq("user_id", userId).eq("drank_alcohol", true).gte("date", monday),
    admin.from("income_events").select("amount").eq("user_id", userId).gte("date", today.slice(0, 7) + "-01"),
    admin.from("health_metrics").select("value").eq("user_id", userId).eq("type", "weight").order("date", { ascending: false }).limit(1),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "macro_targets").maybeSingle(),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "smolov").maybeSingle(),
  ]);

  const lines: string[] = [];

  const gymDays = new Set((sets ?? []).map((s) => String(s.date))).size;
  lines.push(`Gym: ${gymDays}/6 sessions`);

  const targets = macroTargets(
    lastWeight?.[0] ? Number(lastWeight[0].value) : null,
    (overridesRow?.value ?? null) as MacroOverrides | null
  );
  const calTarget =
    targets.calories.target +
    (smolovSurplusActive((smolovRow?.value ?? null) as SmolovSettings | null, today) ? 400 : 0);
  const daysLogged = (macros ?? []).length;
  if (daysLogged) {
    const avgCal = Math.round((macros ?? []).reduce((s, m) => s + Number(m.calories ?? 0), 0) / daysLogged);
    const avgProt = Math.round((macros ?? []).reduce((s, m) => s + Number(m.protein_g ?? 0), 0) / daysLogged);
    lines.push(`Food: ${daysLogged}/7 days logged · avg ${avgCal.toLocaleString()} cal (target ${calTarget.toLocaleString()}), ${avgProt}g protein`);
  } else {
    lines.push("Food: nothing logged this week");
  }

  const goalOz = Number(waterGoal?.value);
  if (Number.isFinite(goalOz) && goalOz > 0) {
    const byDay = new Map<string, number>();
    for (const w of water ?? []) {
      byDay.set(String(w.date), (byDay.get(String(w.date)) ?? 0) + Number(w.amount_oz));
    }
    const daysHit = [...byDay.values()].filter((v) => v >= goalOz).length;
    lines.push(`Water: goal hit ${daysHit}/7 days`);
  }

  const kept = (commitments ?? []).filter((c) => c.status === "kept").length;
  const total = (commitments ?? []).length;
  if (total) lines.push(`Promises: ${kept}/${total} kept`);

  const drinkNights = (drinks ?? []).length;
  lines.push(drinkNights ? `Alcohol: ${drinkNights} night${drinkNights === 1 ? "" : "s"}` : "Alcohol: dry week");

  const monthIncome = (income ?? []).reduce((s, r) => s + Number(r.amount), 0);
  if (monthIncome > 0) lines.push(`Income this month: $${Math.round(monthIncome).toLocaleString()}`);

  return sendPush(admin, userId, {
    title: "📊 Week in review",
    body: lines.join("\n"),
    url: "/",
    tag: "weekly-digest",
  });
}

// Sunday 6pm ET.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: subs } = await admin.from("push_subscriptions").select("user_id");
  const userIds = [...new Set((subs ?? []).map((s) => s.user_id))];
  const results: Record<string, unknown> = {};
  for (const id of userIds) {
    results[id] = await digestForUser(admin, id);
  }
  return NextResponse.json({ ok: true, users: userIds.length, results });
}
