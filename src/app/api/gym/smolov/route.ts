import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";
import { weekdayOf } from "@/lib/gym";

const DAY_NAME = "Smolov Jr — Bench";
// The owner's barbell press is the incline bench (noted max 185) — the cycle runs on it.
const EXERCISE_NAME = "Incline Barbell Bench (Smolov Jr)";

// Enter/exit Smolov Jr mode. Start creates the bench day+exercise and stores
// {one_rm, start} in user_settings; the Gym page computes prescriptions from it.
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const action = body?.action;
  const admin = createAdminClient();

  if (action === "stop") {
    await admin.from("user_settings").delete().eq("user_id", user.id).eq("key", "smolov");
    await admin
      .from("gym_days")
      .update({ active: false })
      .eq("user_id", user.id)
      .eq("name", DAY_NAME);
    return NextResponse.json({ ok: true, stopped: true });
  }

  // Toggle just the +400 kcal food surplus without leaving the program.
  if (action === "surplus") {
    const on = body?.on === true;
    const { data: row } = await admin
      .from("user_settings")
      .select("value")
      .eq("user_id", user.id)
      .eq("key", "smolov")
      .maybeSingle();
    if (!row?.value) {
      return NextResponse.json({ error: "Smolov mode is not active" }, { status: 400 });
    }
    await admin
      .from("user_settings")
      .update({ value: { ...(row.value as object), surplus_off: !on } })
      .eq("user_id", user.id)
      .eq("key", "smolov");
    return NextResponse.json({ ok: true, surplus: on });
  }

  if (action === "start") {
    const oneRm = Number(body?.one_rm);
    if (!Number.isFinite(oneRm) || oneRm < 45 || oneRm > 1000) {
      return NextResponse.json({ error: "one_rm (bench 1RM in lb) required" }, { status: 400 });
    }
    // The program overwrites the CURRENT week: week 1 starts this past Monday.
    const today = todayET();
    let start = typeof body?.start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.start)
      ? body.start
      : today;
    const shiftBack = (weekdayOf(start) + 6) % 7; // Mon=0 … Sun=6
    if (shiftBack > 0) {
      const d = new Date(start + "T12:00:00");
      d.setDate(d.getDate() - shiftBack);
      start = d.toISOString().slice(0, 10);
    }

    const { data: dayRow, error: dayErr } = await admin
      .from("gym_days")
      .upsert(
        { user_id: user.id, name: DAY_NAME, default_weekday: null, position: 99, active: true },
        { onConflict: "user_id,name" }
      )
      .select("id")
      .single();
    if (dayErr || !dayRow) {
      return NextResponse.json({ error: dayErr?.message ?? "day upsert failed" }, { status: 500 });
    }
    const { data: exRow, error: exErr } = await admin
      .from("gym_exercises")
      .upsert(
        {
          user_id: user.id,
          day_id: dayRow.id,
          name: EXERCISE_NAME,
          muscle_group: "chest",
          target_sets: 6,
          rep_low: 3,
          rep_high: 6,
          equipment: "barbell",
          increment_lb: 2.5,
          position: 0,
          active: true,
        },
        { onConflict: "user_id,day_id,name" }
      )
      .select("id")
      .single();
    if (exErr || !exRow) {
      return NextResponse.json({ error: exErr?.message ?? "exercise upsert failed" }, { status: 500 });
    }

    await admin.from("user_settings").upsert(
      {
        user_id: user.id,
        key: "smolov",
        value: { one_rm: oneRm, start, exercise_id: exRow.id, day_id: dayRow.id },
      },
      { onConflict: "user_id,key" }
    );
    return NextResponse.json({ ok: true, start, one_rm: oneRm });
  }

  return NextResponse.json({ error: "action must be start or stop" }, { status: 400 });
}
