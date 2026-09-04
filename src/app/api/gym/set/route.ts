import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";

// Check off a set (upsert weight×reps for today) or undo it.
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const exerciseId = typeof body?.exercise_id === "string" ? body.exercise_id : "";
  const setNumber = Number(body?.set_number);
  const undo = body?.undo === true;
  if (!exerciseId || !Number.isInteger(setNumber) || setNumber < 1) {
    return NextResponse.json({ error: "exercise_id and set_number required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const date = todayET();

  if (undo) {
    await admin
      .from("gym_sets")
      .delete()
      .eq("user_id", user.id)
      .eq("exercise_id", exerciseId)
      .eq("date", date)
      .eq("set_number", setNumber);
    return NextResponse.json({ ok: true, undone: true });
  }

  const weight = Number(body?.weight);
  const reps = Number(body?.reps);
  if (!Number.isFinite(weight) || weight < 0 || !Number.isInteger(reps) || reps < 1) {
    return NextResponse.json({ error: "weight (>= 0) and reps (>= 1) required" }, { status: 400 });
  }

  const { error } = await admin.from("gym_sets").upsert(
    {
      user_id: user.id,
      exercise_id: exerciseId,
      date,
      set_number: setNumber,
      weight,
      reps,
    },
    { onConflict: "user_id,exercise_id,date,set_number" }
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
