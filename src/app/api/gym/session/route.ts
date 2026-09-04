import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";

// Pick which split day today is (mix & match / missed-day moves).
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const dayId = typeof body?.day_id === "string" ? body.day_id : "";
  if (!dayId) return NextResponse.json({ error: "day_id required" }, { status: 400 });

  const admin = createAdminClient();
  const { error } = await admin.from("gym_sessions").upsert(
    { user_id: user.id, date: todayET(), day_id: dayId },
    { onConflict: "user_id,date" }
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
