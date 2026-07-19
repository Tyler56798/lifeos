import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateNutritionReport } from "@/lib/nutrition";

export const maxDuration = 60;

// On-demand regeneration of the weekly nutrition report.
export async function POST() {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const result = await generateNutritionReport(admin, user.id);
  return NextResponse.json(result);
}
