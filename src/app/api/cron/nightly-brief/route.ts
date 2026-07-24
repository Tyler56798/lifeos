import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPush } from "@/lib/push";
import { dueOn, todayET, type Compound } from "@/lib/supplements";
import { macroTargets, type MacroOverrides } from "@/lib/nutrition-targets";
import { smolovState, smolovSurplusActive, weekdayOf, type GymSet, type SmolovSettings } from "@/lib/gym";

export const maxDuration = 60;

type Admin = ReturnType<typeof createAdminClient>;

// 9:30pm ET: close out today (what's still open) and stage tomorrow.
async function briefForUser(admin: Admin, userId: string) {
  const today = todayET();
  const tomorrow = (() => {
    const d = new Date(today + "T12:00:00");
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  })();

  const [
    { data: macrosToday },
    { data: lastWeight },
    { data: overridesRow },
    { data: smolovRow },
    { data: gymDays },
    { data: gymSetsToday },
    { data: compounds },
    { data: intakeToday },
    { data: waterGoal },
    { data: waterToday },
  ] = await Promise.all([
    admin.from("macros").select("calories, protein_g").eq("user_id", userId).eq("date", today).maybeSingle(),
    admin.from("health_metrics").select("value").eq("user_id", userId).eq("type", "weight").order("date", { ascending: false }).limit(1),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "macro_targets").maybeSingle(),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "smolov").maybeSingle(),
    admin.from("gym_days").select("id, name, default_weekday").eq("user_id", userId).eq("active", true),
    admin.from("gym_sets").select("id").eq("user_id", userId).eq("date", today).limit(1),
    admin.from("compounds").select("*").eq("user_id", userId).eq("active", true),
    admin.from("supplement_intake").select("compound_id").eq("user_id", userId).eq("date", today),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "water_goal_oz").maybeSingle(),
    admin.from("water_intake").select("amount_oz").eq("user_id", userId).eq("date", today),
  ]);

  const smolov = (smolovRow?.value ?? null) as SmolovSettings | null;
  const lines: string[] = [];

  // Food: where the day landed
  const targets = macroTargets(
    lastWeight?.[0] ? Number(lastWeight[0].value) : null,
    (overridesRow?.value ?? null) as MacroOverrides | null
  );
  const calTarget = targets.calories.target + (smolovSurplusActive(smolov, today) ? 400 : 0);
  if (macrosToday?.calories != null) {
    const cal = Math.round(Number(macrosToday.calories));
    const diff = cal - calTarget;
    const prot = Math.round(Number(macrosToday.protein_g ?? 0));
    lines.push(
      diff < -300
        ? `Food: ${cal.toLocaleString()} cal — ${Math.abs(diff)} under target. A protein snack before bed closes most of that.`
        : `Food: ${cal.toLocaleString()} cal (${diff >= 0 ? "+" : ""}${diff} vs target) · ${prot}g protein`
    );
  } else {
    lines.push("Food: nothing logged today");
  }

  // Doses still unconfirmed
  const taken = new Set((intakeToday ?? []).map((i) => i.compound_id));
  const missing = ((compounds ?? []) as Compound[]).filter((c) => dueOn(c, today) && !taken.has(c.id));
  if (missing.length) {
    lines.push(`Unconfirmed: ${missing.map((c) => c.name.replace(/\s*\(.*\)/, "")).join(", ")}`);
  }

  // Water final
  const goalOz = Number(waterGoal?.value);
  if (Number.isFinite(goalOz) && goalOz > 0) {
    const consumed = (waterToday ?? []).reduce((s, r) => s + Number(r.amount_oz), 0);
    lines.push(consumed >= goalOz ? `Water: ${consumed}/${goalOz} oz ✓` : `Water: ${consumed}/${goalOz} oz — short`);
  }

  // Gym today + tomorrow's plan
  const smolovToday = smolov ? smolovState(smolov, today) : null;
  const trainedToday = !!gymSetsToday?.length;
  if (smolovToday?.phase === "running" && smolovToday.session && !trainedToday) {
    lines.push("Smolov session NOT logged — that's a hole in the cycle");
  }
  const smolovTomorrow = smolov ? smolovState(smolov, tomorrow) : null;
  if (smolovTomorrow?.phase === "running" && smolovTomorrow.session && smolovTomorrow.weight != null) {
    lines.push(`Tomorrow: Smolov ${smolovTomorrow.session.sets}×${smolovTomorrow.session.reps} @ ${smolovTomorrow.weight} lb`);
  } else {
    const planned = (gymDays ?? []).find(
      (d) => d.default_weekday === weekdayOf(tomorrow) && !/smolov/i.test(d.name)
    );
    lines.push(planned ? `Tomorrow: ${planned.name}` : "Tomorrow: rest day");
  }

  return sendPush(admin, userId, {
    title: "🌙 Day close",
    body: lines.join("\n"),
    url: "/",
    tag: "nightly-brief",
  });
}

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
    results[id] = await briefForUser(admin, id);
  }
  return NextResponse.json({ ok: true, users: userIds.length, results });
}
