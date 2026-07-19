import "server-only";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

// Data every page passes to the AppShell: chat transcript + notification list.
// Notifications are the daily-accountability set (the push version of these
// arrives with the Phase 5 nag engine).
export async function getShellData(supabase: Supabase) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

  const [{ data: chat }, { data: weightToday }, { data: foodToday }, { count: unreviewed }, { data: manualAccounts }] =
    await Promise.all([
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
    ]);

  const notifications: string[] = [];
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
  };
}
