import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";
import { getWaterState } from "@/lib/water";

// Log water from the UI: one bottle by default, or an explicit oz amount.
// { undo: true } removes today's most recent entry.
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const admin = createAdminClient();
  const today = todayET();

  if (body?.undo === true) {
    const { data: last } = await admin
      .from("water_intake")
      .select("id")
      .eq("user_id", user.id)
      .eq("date", today)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (last) await admin.from("water_intake").delete().eq("id", last.id);
    return NextResponse.json({ ok: true, undone: !!last });
  }

  const state = await getWaterState(admin, user.id);
  const oz = Number.isFinite(Number(body?.oz)) && Number(body?.oz) > 0 ? Number(body.oz) : state.bottleOz;
  if (!oz) {
    return NextResponse.json(
      { error: "No bottle size set — tell chat your bottle size first" },
      { status: 400 }
    );
  }

  const { error } = await admin.from("water_intake").insert({
    user_id: user.id,
    date: today,
    amount_oz: oz,
    label: body?.oz ? null : "bottle",
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, added_oz: oz, total_oz: state.consumedOz + oz });
}
