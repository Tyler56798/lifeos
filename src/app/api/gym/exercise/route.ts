import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Adjust an exercise's working weight (the +/- steppers on the Gym page).
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const exerciseId = typeof body?.exercise_id === "string" ? body.exercise_id : "";
  const weight = Number(body?.current_weight);
  if (!exerciseId || !Number.isFinite(weight) || weight < 0 || weight > 2000) {
    return NextResponse.json({ error: "exercise_id and current_weight required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("gym_exercises")
    .update({ current_weight: weight })
    .eq("user_id", user.id)
    .eq("id", exerciseId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
