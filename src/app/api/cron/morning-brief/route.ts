import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPush } from "@/lib/push";
import { dueOn, todayET, type Compound } from "@/lib/supplements";
import { macroTargets } from "@/lib/nutrition-targets";
import { smolovState, smolovSurplusActive, weekdayOf, type GymSet, type SmolovSettings } from "@/lib/gym";

export const maxDuration = 60;

type Admin = ReturnType<typeof createAdminClient>;

const SMOLOV_OFF_DAY: Record<number, string> = {
  0: "Rest day — eat, hydrate, sleep.",
  2: "Accessory day: back + biceps + abs, 2–3 reps shy.",
  4: "Accessory day: legs + abs, light-moderate.",
};

async function briefForUser(admin: Admin, userId: string) {
  const today = todayET();
  const yesterday = (() => {
    const d = new Date(today + "T12:00:00");
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  const [
    { data: oura },
    { data: smolovRow },
    { data: gymDays },
    { data: compounds },
    { data: yMacros },
    { data: lastWeight },
    { data: waterGoal },
    { data: macroOverridesRow },
    { count: unreviewed },
    { data: commitments },
  ] = await Promise.all([
    admin.from("oura_daily").select("readiness, sleep_score, total_sleep_hours").eq("user_id", userId).eq("date", today).maybeSingle(),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "smolov").maybeSingle(),
    admin.from("gym_days").select("id, name, default_weekday").eq("user_id", userId).eq("active", true),
    admin.from("compounds").select("*").eq("user_id", userId).eq("active", true),
    admin.from("macros").select("calories, protein_g").eq("user_id", userId).eq("date", yesterday).maybeSingle(),
    admin.from("health_metrics").select("value").eq("user_id", userId).eq("type", "weight").order("date", { ascending: false }).limit(1),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "water_goal_oz").maybeSingle(),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "macro_targets").maybeSingle(),
    admin.from("transactions").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("reviewed", false),
    admin
      .from("task_commitments")
      .select("committed_for, tasks(title)")
      .eq("user_id", userId)
      .eq("status", "active")
      .gte("committed_for", today + "T00:00:00")
      .lt("committed_for", today + "T23:59:59"),
  ]);

  const lines: string[] = [];

  // Recovery
  if (oura?.readiness != null) {
    const sleepH = oura.total_sleep_hours != null ? ` · slept ${Number(oura.total_sleep_hours).toFixed(1)}h` : "";
    lines.push(`Readiness ${oura.readiness}${sleepH}${Number(oura.readiness) < 70 ? " — go easy today" : ""}`);
  }

  // Training
  const smolov = (smolovRow?.value ?? null) as SmolovSettings | null;
  if (smolov) {
    const { data: sets } = await admin
      .from("gym_sets")
      .select("exercise_id, date, set_number, weight, reps")
      .eq("user_id", userId)
      .eq("exercise_id", smolov.exercise_id)
      .gte("date", smolov.start);
    const st = smolovState(smolov, today, (sets ?? []) as GymSet[]);
    if (st.phase === "running" && st.session && st.weight != null) {
      lines.push(`Smolov wk ${st.week}: ${st.session.sets}×${st.session.reps} @ ${st.weight} lb`);
    } else if (st.phase === "running") {
      lines.push(`Smolov wk ${st.week}: ${SMOLOV_OFF_DAY[weekdayOf(today)] ?? "off-plan day"}`);
    } else if (st.phase === "test") {
      lines.push("Smolov test week — rest 3-4 days, then max out");
    }
  } else {
    const dayName = (gymDays ?? []).find((d) => d.default_weekday === weekdayOf(today))?.name;
    lines.push(dayName ? `Gym: ${dayName}` : "Gym: rest day");
  }

  // Yesterday's fuel vs target (Smolov adds its surplus)
  const targets = macroTargets(
    lastWeight?.[0] ? Number(lastWeight[0].value) : null,
    (macroOverridesRow?.value ?? null) as import("@/lib/nutrition-targets").MacroOverrides | null
  );
  const calTarget = targets.calories.target + (smolovSurplusActive(smolov, today) ? 400 : 0);
  if (yMacros?.calories != null) {
    const diff = Math.round(Number(yMacros.calories) - calTarget);
    lines.push(
      `Yesterday: ${Math.round(Number(yMacros.calories)).toLocaleString()} cal (${diff >= 0 ? "+" : ""}${diff}), ${Math.round(Number(yMacros.protein_g ?? 0))}g protein`
    );
  } else {
    lines.push(`No food logged yesterday — target today is ${calTarget.toLocaleString()} cal`);
  }

  // Supplements + water
  const due = ((compounds ?? []) as Compound[]).filter((c) => dueOn(c, today)).length;
  const goalOz = Number(waterGoal?.value);
  const bits: string[] = [];
  if (due) bits.push(`${due} dose${due === 1 ? "" : "s"} on deck`);
  if (Number.isFinite(goalOz) && goalOz > 0) bits.push(`${goalOz} oz water`);
  if (bits.length) lines.push(bits.join(" · "));

  // Money + promises
  if (unreviewed) lines.push(`${unreviewed} transaction${unreviewed === 1 ? "" : "s"} to review`);
  for (const c of commitments ?? []) {
    const title = (c.tasks as { title?: string } | null)?.title ?? "task";
    const time = new Date(c.committed_for).toLocaleTimeString("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      minute: "2-digit",
    });
    lines.push(`Promise due: ${title} by ${time}`);
  }

  const weekday = new Date(today + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  return sendPush(admin, userId, {
    title: `☀️ ${weekday}`,
    body: lines.join("\n"),
    url: "/",
    tag: "morning-brief",
  });
}

// One push at 8:15am ET with the day already laid out.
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
