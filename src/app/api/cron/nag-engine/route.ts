import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPush, type PushPayload } from "@/lib/push";
import { dueOn, todayET, type Compound } from "@/lib/supplements";
import { etHour, getWaterState } from "@/lib/water";
import { smolovState, weekdayOf, type SmolovSettings } from "@/lib/gym";

export const maxDuration = 60;

// Runs every 30 minutes. Decides who needs to be nagged about what, respecting
// quiet hours, per-target cadence (nag_state), and a per-run cap so a backlog
// never turns into a notification blast.
const QUIET_START = 22; // 10pm ET
const QUIET_END = 8; // 8am ET
const MAX_PUSHES_PER_RUN = 3;

type Admin = ReturnType<typeof createAdminClient>;

type Candidate = {
  // Lower = more important; sorted before sending.
  rank: number;
  kind: string;
  targetKey: string;
  minGapHours: number;
  payload: (level: number) => PushPayload;
};

function hoursSince(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 3600000;
}

function fmtCommitTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function runForUser(admin: Admin, userId: string) {
  const today = todayET();
  const hour = etHour();
  const now = new Date().toISOString();

  // A commitment whose time passed while still active is a broken promise —
  // record the miss (this is what the kept-commitment rate counts).
  await admin
    .from("task_commitments")
    .update({ status: "missed", resolved_at: now })
    .eq("user_id", userId)
    .eq("status", "active")
    .lt("committed_for", now);

  const [
    { data: compounds },
    { data: intake },
    { data: tasks },
    { data: commitments },
    { data: weightToday },
    { data: nagRows },
    { data: gymDayRows },
    { data: gymSetsToday },
    { data: smolovRow },
    water,
  ] = await Promise.all([
    admin.from("compounds").select("*").eq("user_id", userId).eq("active", true),
    admin.from("supplement_intake").select("compound_id").eq("user_id", userId).eq("date", today),
    admin
      .from("tasks")
      .select("id, title, reason, priority, status, deadline")
      .eq("user_id", userId)
      .neq("status", "done"),
    admin
      .from("task_commitments")
      .select("task_id, committed_for, status, created_at")
      .eq("user_id", userId)
      .in("status", ["active", "missed"])
      .order("created_at", { ascending: false }),
    admin
      .from("health_metrics")
      .select("id")
      .eq("user_id", userId)
      .eq("type", "weight")
      .eq("date", today)
      .limit(1),
    admin.from("nag_state").select("kind, target_key, level, last_sent_at").eq("user_id", userId),
    admin.from("gym_days").select("id, name, default_weekday").eq("user_id", userId).eq("active", true),
    admin.from("gym_sets").select("id").eq("user_id", userId).eq("date", today).limit(1),
    admin.from("user_settings").select("value").eq("user_id", userId).eq("key", "smolov").maybeSingle(),
    getWaterState(admin, userId),
  ]);

  const nagState = new Map(
    (nagRows ?? []).map((r) => [`${r.kind}:${r.target_key}`, { level: r.level, last: r.last_sent_at }])
  );
  const candidates: Candidate[] = [];
  const push = (c: Candidate) => {
    const prev = nagState.get(`${c.kind}:${c.targetKey}`);
    if (prev && hoursSince(prev.last) < c.minGapHours) return;
    candidates.push(c);
  };

  // ---- Supplement dose confirmation (the "did you actually take it" nags) ----
  const taken = new Set((intake ?? []).map((i) => i.compound_id));
  const due = ((compounds ?? []) as Compound[]).filter((c) => dueOn(c, today));
  const isNight = (c: Compound) => /night/i.test(c.timing ?? "");
  const groups: Array<{ key: string; label: string; items: Compound[]; startHour: number; gap: number }> = [
    { key: `am:${today}`, label: "morning", items: due.filter((c) => !isNight(c)), startHour: 9, gap: 2 },
    { key: `pm:${today}`, label: "night", items: due.filter(isNight), startHour: 20, gap: 1.5 },
  ];
  for (const g of groups) {
    const missing = g.items.filter((c) => !taken.has(c.id));
    if (!missing.length || hour < g.startHour) continue;
    const names = missing.map((c) => c.name.replace(/\s*\(.*\)/, "")).join(", ");
    push({
      rank: 2,
      kind: "supp",
      targetKey: g.key,
      minGapHours: g.gap,
      payload: (level) => ({
        title:
          level === 0
            ? `Confirm your ${g.label} stack`
            : level === 1
              ? `Still unconfirmed: ${g.label} doses`
              : `${missing.length} dose${missing.length === 1 ? "" : "s"} NOT confirmed`,
        body: `${names} — tap Take on the Health page or tell chat, so a missed dose never goes silent. (${g.items.length - missing.length}/${g.items.length} done)`,
        url: "/health#supplements",
        tag: `supp-${g.label}`,
      }),
    });
  }

  // ---- Water pace ----
  if (water.goalOz && water.behindOz != null && hour >= 10 && hour <= 21.5) {
    const slack = Math.max(water.bottleOz ?? 8, water.goalOz * 0.1);
    if (water.behindOz > slack) {
      const bottles = water.bottleOz ? Math.ceil(water.behindOz / water.bottleOz) : null;
      push({
        rank: 3,
        kind: "water",
        targetKey: today,
        minGapHours: 2,
        payload: (level) => ({
          title: level === 0 ? "Water check" : "Falling behind on water",
          body: `${water.consumedOz}/${water.goalOz} oz so far — ${water.behindOz} oz behind pace${bottles ? ` (~${bottles} bottle${bottles === 1 ? "" : "s"})` : ""}. Drink one and log it.`,
          url: "/health#supplements",
          tag: "water",
        }),
      });
    }
  }

  // ---- Gym session (no sets logged on a scheduled training day) ----
  const smolovSettings = (smolovRow?.value ?? null) as SmolovSettings | null;
  const smolovNow = smolovSettings ? smolovState(smolovSettings, today) : null;
  const plannedGym =
    smolovNow?.phase === "running"
      ? smolovNow.session
        ? `Smolov ${smolovNow.session.sets}×${smolovNow.session.reps}`
        : null // Smolov off-days are optional accessories — no nag
      : (gymDayRows ?? []).find(
          (d) => d.default_weekday === weekdayOf(today) && !/smolov/i.test(d.name)
        )?.name ?? null;
  if (plannedGym && !gymSetsToday?.length && hour >= 17 && hour <= 21.5) {
    const isSmolovDay = !!smolovNow?.session;
    push({
      rank: isSmolovDay ? 2 : 3,
      kind: "gym",
      targetKey: today,
      minGapHours: 2.5,
      payload: (level) => ({
        title:
          level === 0
            ? `Gym day: ${plannedGym}`
            : isSmolovDay
              ? "Smolov session still not logged"
              : "Training day is slipping away",
        body: isSmolovDay
          ? `No sets logged. Skipping a Smolov session breaks the cycle — get it in tonight or shift the week tomorrow.`
          : `${plannedGym} is on the schedule and nothing's logged. Get in, or pick a different day on the Gym tab so the week shifts honestly.`,
        url: isSmolovDay ? "/smolov" : "/gym",
        tag: "gym",
      }),
    });
  }

  // ---- Morning weigh-in ----
  if (!weightToday?.length && hour >= 9 && hour < 11) {
    push({
      rank: 5,
      kind: "weigh",
      targetKey: today,
      minGapHours: 24,
      payload: () => ({
        title: "Morning weigh-in",
        body: "No weight logged today — hop on the scale and say the number.",
        url: "/",
        tag: "weigh",
      }),
    });
  }

  // ---- Task nags: commitments first, then plain deadlines ----
  // Latest commitment row per task governs its phase.
  const latestCommit = new Map<string, { committed_for: string; status: string }>();
  for (const c of commitments ?? []) {
    if (!latestCommit.has(c.task_id)) latestCommit.set(c.task_id, c);
  }

  for (const t of tasks ?? []) {
    const commit = latestCommit.get(t.id);
    const pr = t.priority as "high" | "med" | "low";
    const reason = t.reason ? ` You said: “${t.reason}.”` : "";

    if (commit?.status === "missed") {
      // Broken promise — most aggressive tier. Cannot be silently dismissed:
      // the only off-ramps are complete_task or reschedule_task.
      const gap = pr === "high" ? 1 : pr === "med" ? 2 : 6;
      push({
        rank: 1,
        kind: "task",
        targetKey: t.id,
        minGapHours: gap,
        payload: (level) => ({
          title:
            level < 2 ? `Missed commitment: ${t.title}` : `Still broken: ${t.title}`,
          body: `You committed to ${fmtCommitTime(commit.committed_for)} and it passed.${reason} Complete it or name a new time in chat — those are the only ways this stops.`,
          url: "/",
          tag: `task-${t.id}`,
        }),
      });
      continue;
    }

    const dueIso = commit?.status === "active" ? commit.committed_for : t.deadline;
    if (!dueIso) {
      if (pr === "high") {
        push({
          rank: 6,
          kind: "task",
          targetKey: t.id,
          minGapHours: 24,
          payload: () => ({
            title: `Open: ${t.title}`,
            body: `High-priority task with no deadline.${reason} Give it a time in chat to lock it in.`,
            url: "/",
            tag: `task-${t.id}`,
          }),
        });
      }
      continue;
    }

    const hoursLeft = (new Date(dueIso).getTime() - Date.now()) / 3600000;
    const label = commit ? "You committed to" : "Due";
    if (hoursLeft < 0) {
      // Plain deadline passed (no formal commitment) — sharp but below broken promises.
      const gap = pr === "high" ? 2 : pr === "med" ? 6 : 24;
      push({
        rank: 2,
        kind: "task",
        targetKey: t.id,
        minGapHours: gap,
        payload: () => ({
          title: `Overdue: ${t.title}`,
          body: `Deadline was ${fmtCommitTime(dueIso)}.${reason} Finish it or reschedule in chat.`,
          url: "/",
          tag: `task-${t.id}`,
        }),
      });
    } else if (hoursLeft <= 24) {
      const gap = pr === "high" ? 3 : pr === "med" ? 8 : 24;
      push({
        rank: 4,
        kind: "task",
        targetKey: t.id,
        minGapHours: gap,
        payload: () => ({
          title: `Coming up: ${t.title}`,
          body: `${label} ${fmtCommitTime(dueIso)} — about ${Math.max(1, Math.round(hoursLeft))}h away.${reason}`,
          url: "/",
          tag: `task-${t.id}`,
        }),
      });
    } else if (hoursLeft <= 72) {
      push({
        rank: 6,
        kind: "task",
        targetKey: t.id,
        minGapHours: 24,
        payload: () => ({
          title: `Heads up: ${t.title}`,
          body: `${label} ${fmtCommitTime(dueIso)}.${reason}`,
          url: "/",
          tag: `task-${t.id}`,
        }),
      });
    }
  }

  // ---- Send, most important first, capped per run ----
  candidates.sort((a, b) => a.rank - b.rank);
  const sent: string[] = [];
  for (const c of candidates.slice(0, MAX_PUSHES_PER_RUN)) {
    const prev = nagState.get(`${c.kind}:${c.targetKey}`);
    const level = prev ? prev.level + 1 : 0;
    const result = await sendPush(admin, userId, c.payload(level));
    if (result.sent > 0) {
      await admin.from("nag_state").upsert(
        {
          user_id: userId,
          kind: c.kind,
          target_key: c.targetKey,
          level,
          last_sent_at: new Date().toISOString(),
        },
        { onConflict: "user_id,kind,target_key" }
      );
      sent.push(`${c.kind}:${c.targetKey}`);
    }
  }
  return sent;
}

export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const hour = etHour();
  if (hour >= QUIET_START || hour < QUIET_END) {
    return NextResponse.json({ ok: true, skipped: "quiet hours" });
  }

  const admin = createAdminClient();
  const { data: subs } = await admin.from("push_subscriptions").select("user_id");
  const userIds = [...new Set((subs ?? []).map((s) => s.user_id))];
  if (!userIds.length) return NextResponse.json({ ok: true, skipped: "no push subscriptions" });

  const results: Record<string, string[]> = {};
  for (const id of userIds) {
    results[id] = await runForUser(admin, id);
  }
  return NextResponse.json({ ok: true, results });
}
