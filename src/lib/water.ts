import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";

type Admin = ReturnType<typeof createAdminClient>;

// Waking window for the pace line: 8:00–22:00 ET.
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 22;

export function etHour(): number {
  const parts = new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  });
  const [h, m] = parts.split(":").map(Number);
  return h + m / 60;
}

export type WaterState = {
  bottleOz: number | null;
  goalOz: number | null;
  consumedOz: number;
  bottles: number;
  // Where you "should" be right now if you drink evenly 8am–10pm.
  expectedOz: number | null;
  behindOz: number | null;
};

export async function getWaterState(admin: Admin, userId: string): Promise<WaterState> {
  const [{ data: settings }, { data: rows }] = await Promise.all([
    admin
      .from("user_settings")
      .select("key, value")
      .eq("user_id", userId)
      .in("key", ["water_bottle_oz", "water_goal_oz"]),
    admin
      .from("water_intake")
      .select("amount_oz")
      .eq("user_id", userId)
      .eq("date", todayET()),
  ]);

  const setting = (key: string) => {
    const v = settings?.find((s) => s.key === key)?.value;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const bottleOz = setting("water_bottle_oz");
  const goalOz = setting("water_goal_oz");
  const consumedOz = (rows ?? []).reduce((s, r) => s + Number(r.amount_oz), 0);

  let expectedOz: number | null = null;
  let behindOz: number | null = null;
  if (goalOz) {
    const frac = Math.min(1, Math.max(0, (etHour() - DAY_START_HOUR) / (DAY_END_HOUR - DAY_START_HOUR)));
    expectedOz = Math.round(goalOz * frac);
    behindOz = Math.max(0, expectedOz - consumedOz);
  }

  return { bottleOz, goalOz, consumedOz, bottles: rows?.length ?? 0, expectedOz, behindOz };
}
