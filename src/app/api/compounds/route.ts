import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { COMPOUND_CATEGORIES } from "@/lib/supplements";

// Protocol management (owner or coach). POST upserts one compound; DELETE
// retires it (active = false — intake history stays).
export async function POST(request: Request) {
  const actor = await getHealthActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = (await request.json().catch(() => null)) ?? {};

  const name = String(b.name ?? "").trim().slice(0, 120);
  const category = String(b.category ?? "supplement");
  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });
  if (!COMPOUND_CATEGORIES.some((c) => c.key === category)) {
    return NextResponse.json({ error: "bad category" }, { status: 400 });
  }
  const num = (v: unknown) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const int = (v: unknown) => (v === "" || v == null ? null : Number.isInteger(Number(v)) ? Number(v) : null);
  const str = (v: unknown, max: number) => {
    const s = String(v ?? "").trim();
    return s ? s.slice(0, max) : null;
  };
  const schedule = b.schedule === "weekdays" ? "weekdays" : "daily";
  const row = {
    user_id: actor.id,
    name,
    kind: category === "supplement" ? "supplement" : "compound",
    category,
    dose: num(b.dose),
    unit: str(b.unit, 20),
    timing: str(b.timing, 120),
    instructions: str(b.instructions, 2000),
    schedule,
    cycle_weeks_on: int(b.cycle_weeks_on),
    cycle_weeks_off: int(b.cycle_weeks_off),
    cycle_started: /^\d{4}-\d{2}-\d{2}$/.test(String(b.cycle_started ?? "")) ? String(b.cycle_started) : null,
    notes: str(b.notes, 2000),
    active: b.active === false ? false : true,
  };

  const admin = createAdminClient();
  const id = typeof b.id === "string" ? b.id : "";
  const query = id
    ? admin.from("compounds").update(row).eq("user_id", actor.id).eq("id", id)
    : admin.from("compounds").upsert(row, { onConflict: "user_id,name" });
  const { data, error } = await query.select("id, name, category").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, compound: data, by: actor.role });
}

export async function DELETE(request: Request) {
  const actor = await getHealthActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = (await request.json().catch(() => null)) ?? {};
  const id = typeof b.id === "string" ? b.id : "";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const admin = createAdminClient();
  const { error } = await admin
    .from("compounds")
    .update({ active: false })
    .eq("user_id", actor.id)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
