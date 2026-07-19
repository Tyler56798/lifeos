import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// Generates (or regenerates) the nutrition report for the trailing 7 days:
// aggregates micros from food_logs, has Claude write keep/reduce/add advice.
export async function generateNutritionReport(admin: Admin, userId: string) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const weekAgo = new Date(Date.now() - 7 * 86400000).toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  });

  const { data: logs } = await admin
    .from("food_logs")
    .select("date, description, protein_g, carbs_g, fat_g, calories, micros")
    .eq("user_id", userId)
    .gte("date", weekAgo)
    .lte("date", today)
    .order("date");
  if (!logs?.length) return { skipped: "no food logged this week" };

  const daysLogged = new Set(logs.map((l) => String(l.date))).size;
  const microTotals: Record<string, number> = {};
  let protein = 0, carbs = 0, fat = 0, calories = 0;
  for (const l of logs) {
    protein += Number(l.protein_g ?? 0);
    carbs += Number(l.carbs_g ?? 0);
    fat += Number(l.fat_g ?? 0);
    calories += Number(l.calories ?? 0);
    for (const [k, v] of Object.entries((l.micros ?? {}) as Record<string, unknown>)) {
      if (Number.isFinite(Number(v))) microTotals[k] = (microTotals[k] ?? 0) + Number(v);
    }
  }

  const foodList = logs.map((l) => `${l.date}: ${l.description}`).join("\n");
  const prompt = `You are the nutrition analyst for a private health dashboard. The owner (early-20s male, lifts weights, tracks macros) logged food on ${daysLogged} of the last 7 days.

Weekly totals across ${daysLogged} logged days:
- Macros: ${protein.toFixed(0)}g protein, ${carbs.toFixed(0)}g carbs, ${fat.toFixed(0)}g fat, ${calories.toFixed(0)} calories
- Micronutrients (unit in key name, totals for the week): ${JSON.stringify(microTotals)}

Foods eaten:
${foodList}

Write a concise weekly report (plain text, no markdown headers) with exactly these sections:
1. "Micronutrient status:" — compare per-day averages against typical daily targets for an active young male; name what's adequate, what's low, what's excessive. Only mention nutrients with meaningful data or notable absence.
2. "Keep:" — 2-4 foods from the list pulling their weight nutritionally.
3. "Reduce:" — anything overrepresented (sodium bombs, etc.), or "nothing stands out".
4. "Add:" — 2-4 specific foods that would cover the gaps you identified.
Keep the whole report under 250 words. Note that estimates are dictation-based and approximate. This is dietary information, not medical advice.`;

  const anthropic = new Anthropic();
  const response = await anthropic.messages.create({
    model: process.env.CLAUDE_MODEL ?? "claude-sonnet-5",
    max_tokens: 1000,
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") return { skipped: "model declined" };
  const content = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!content) return { skipped: "empty report" };

  // Week key = the Monday of the current week (ET)
  const now = new Date();
  const dow = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" })
      .format(now) === "Sun"
      ? 7
      : new Date(today + "T12:00:00").getDay()
  );
  const monday = new Date(new Date(today + "T12:00:00").getTime() - (dow - 1) * 86400000)
    .toISOString()
    .slice(0, 10);

  const { error } = await admin.from("weekly_reports").upsert(
    {
      user_id: userId,
      week_start: monday,
      content,
      data: { microTotals, daysLogged, protein, carbs, fat, calories },
    },
    { onConflict: "user_id,week_start" }
  );
  if (error) return { error: error.message };
  return { ok: true, week_start: monday, days_logged: daysLogged };
}
