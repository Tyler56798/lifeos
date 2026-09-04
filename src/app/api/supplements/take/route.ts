import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayET } from "@/lib/supplements";

// Mark a compound taken today (or undo it).
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const compoundId = typeof body?.compound_id === "string" ? body.compound_id : "";
  const undo = body?.undo === true;
  if (!compoundId) return NextResponse.json({ error: "compound_id required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: compound } = await admin
    .from("compounds")
    .select("id, dose, unit")
    .eq("user_id", user.id)
    .eq("id", compoundId)
    .single();
  if (!compound) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const today = todayET();
  if (undo) {
    await admin
      .from("supplement_intake")
      .delete()
      .eq("user_id", user.id)
      .eq("compound_id", compound.id)
      .eq("date", today);
    return NextResponse.json({ ok: true, undone: true });
  }

  const { error } = await admin.from("supplement_intake").insert({
    user_id: user.id,
    compound_id: compound.id,
    date: today,
    dose: compound.dose,
    unit: compound.unit,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
