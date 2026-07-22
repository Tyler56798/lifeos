import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { dueOn, type Compound } from "@/lib/supplements";
import { etHour } from "@/lib/water";

type Supabase = Awaited<ReturnType<typeof createClient>>;

// Data every page passes to the AppShell: chat transcript + notification list.
// The nag-engine cron pushes the same accountability set to the phone.
export async function getShellData(supabase: Supabase) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

  const {
    data: { user: shellUser },
  } = await supabase.auth.getUser();
  const demoMode =
    !!process.env.DEMO_EMAIL &&
    shellUser?.email?.toLowerCase() === process.env.DEMO_EMAIL.toLowerCase();

  const [
    { data: chat },
    { data: weightToday },
    { data: foodToday },
    { count: unreviewed },
    { data: manualAccounts },
    { data: compounds },
    { data: intakeToday },
    { data: waterSettings },
    { data: waterToday },
  ] = await Promise.all([
      supabase
        .from("chat_messages")
        .select("id, role, content")
        .order("created_at", { ascending: false })
        .limit(30),
      supabase.from("health_metrics").select("id").eq("type", "weight").eq("date", today).limit(1),
      supabase.from("food_logs").select("id").eq("date", today).limit(1),
      supabase
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("reviewed", false),
      supabase
        .from("accounts")
        .select("name, is_stale_after_days, last_updated")
        .eq("source", "manual")
        .not("is_stale_after_days", "is", null),
      supabase.from("compounds").select("*").eq("active", true),
      supabase.from("supplement_intake").select("compound_id").eq("date", today),
      supabase.from("user_settings").select("key, value").in("key", ["water_bottle_oz", "water_goal_oz", "smolov"]),
      supabase.from("water_intake").select("amount_oz").eq("date", today),
    ]);

  const notifications: string[] = [];
  const hour = etHour();

  const taken = new Set((intakeToday ?? []).map((i) => i.compound_id));
  const unconfirmed = ((compounds ?? []) as Compound[]).filter(
    (c) => dueOn(c, today) && !taken.has(c.id) && (/night/i.test(c.timing ?? "") ? hour >= 20 : hour >= 9)
  );
  if (unconfirmed.length) {
    notifications.push(
      `${unconfirmed.length} dose${unconfirmed.length === 1 ? "" : "s"} not confirmed — ${unconfirmed
        .map((c) => c.name.replace(/\s*\(.*\)/, ""))
        .slice(0, 3)
        .join(", ")}${unconfirmed.length > 3 ? "…" : ""}`
    );
  }

  const settingOf = (key: string) => {
    const n = Number(waterSettings?.find((s) => s.key === key)?.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const goalOz = settingOf("water_goal_oz");
  if (goalOz && hour >= 10) {
    const consumed = (waterToday ?? []).reduce((s, r) => s + Number(r.amount_oz), 0);
    const expected = Math.round(goalOz * Math.min(1, Math.max(0, (hour - 8) / 14)));
    const behind = expected - consumed;
    if (behind > Math.max(settingOf("water_bottle_oz") ?? 8, goalOz * 0.1)) {
      notifications.push(`${behind} oz behind water pace (${consumed}/${goalOz} oz)`);
    }
  }
  if (!weightToday?.length) notifications.push("No weigh-in logged today — say “weighed …” in chat");
  if (!foodToday?.length) notifications.push("No food logged today — dictate what you ate");
  if (unreviewed) {
    notifications.push(`${unreviewed} transaction${unreviewed === 1 ? "" : "s"} waiting for review`);
  }
  const staleCount = (manualAccounts ?? []).filter(
    (a) =>
      Date.now() - new Date(a.last_updated).getTime() >
      (a.is_stale_after_days ?? 30) * 86400000
  ).length;
  if (staleCount) {
    notifications.push(`${staleCount} manual account${staleCount === 1 ? "" : "s"} stale — update values`);
  }

  return {
    chatMessages: ((chat ?? []).reverse() as { id: string; role: "user" | "assistant"; content: string }[]),
    notifications,
    smolovActive: (waterSettings ?? []).some((s) => s.key === "smolov"),
    demoMode,
  };
}
