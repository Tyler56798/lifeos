import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateNutritionReport } from "@/lib/nutrition";

export const maxDuration = 60;

// Sunday-evening nutrition report over the trailing week of food logs.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: rows } = await admin.from("food_logs").select("user_id").limit(1);
  if (!rows?.length) return NextResponse.json({ ok: true, skipped: "no food logs" });

  const result = await generateNutritionReport(admin, rows[0].user_id);
  return NextResponse.json(result);
}
