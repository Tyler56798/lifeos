import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";

// Bulk check-off. Two modes:
//   { day_id }                            → log every remaining set of the day
//   { exercise_id, sets, reps, weight }   → log one exercise fully (Smolov session)
// Already-logged set numbers are left untouched, so partial days finish clean.
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const admin = createAdminClient();
  const date = todayET();

  type Ex = {
    id: string;
    target_sets: number;
    rep_low: number | null;
    rep_high: number | null;
    current_weight: number | null;
  };
  let exercises: Ex[] = [];
  let prescribed: { sets: number; reps: number; weight: number } | null = null;

  if (typeof body?.day_id === "string" && body.day_id) {
    const { data } = await admin
      .from("gym_exercises")
      .select("id, target_sets, rep_low, rep_high, current_weight")
      .eq("user_id", user.id)
      .eq("day_id", body.day_id)
      .eq("active", true);
    exercises = (data ?? []) as Ex[];
    await admin
      .from("gym_sessions")
      .upsert({ user_id: user.id, date, day_id: body.day_id }, { onConflict: "user_id,date" });
  } else if (typeof body?.exercise_id === "string" && body.exercise_id) {
    const sets = Number(body.sets);
    const reps = Number(body.reps);
    const weight = Number(body.weight);
    if (!Number.isInteger(sets) || sets < 1 || !Number.isInteger(reps) || reps < 1 || !Number.isFinite(weight)) {
      return NextResponse.json({ error: "sets, reps, weight required" }, { status: 400 });
    }
    const { data } = await admin
      .from("gym_exercises")
      .select("id, target_sets, rep_low, rep_high, current_weight")
      .eq("user_id", user.id)
      .eq("id", body.exercise_id)
      .single();
    if (!data) return NextResponse.json({ error: "exercise not found" }, { status: 404 });
    exercises = [data as Ex];
    prescribed = { sets, reps, weight };
  } else {
    return NextResponse.json({ error: "day_id or exercise_id required" }, { status: 400 });
  }

  const ids = exercises.map((e) => e.id);
  const { data: logged } = await admin
    .from("gym_sets")
    .select("exercise_id, set_number")
    .eq("user_id", user.id)
    .eq("date", date)
    .in("exercise_id", ids);
  const done = new Set((logged ?? []).map((s) => `${s.exercise_id}:${s.set_number}`));

  const rows = [];
  for (const ex of exercises) {
    const sets = prescribed?.sets ?? ex.target_sets;
    const reps = prescribed?.reps ?? ex.rep_high ?? ex.rep_low ?? 10;
    const weight = prescribed?.weight ?? Number(ex.current_weight ?? 0);
    for (let n = 1; n <= sets; n++) {
      if (!done.has(`${ex.id}:${n}`)) {
        rows.push({ user_id: user.id, exercise_id: ex.id, date, set_number: n, weight, reps });
      }
    }
  }
  if (rows.length) {
    const { error } = await admin.from("gym_sets").insert(rows);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, logged: rows.length });
}
