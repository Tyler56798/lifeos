import { NextResponse } from "next/server";
import { getHealthActor } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Edit a blood panel's note/date.
export async function POST(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (typeof body?.note === "string") update.note = body.note.slice(0, 500);
  if (typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)) update.date = body.date;
  if (!Object.keys(update).length) {
    return NextResponse.json({ error: "note or date required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("blood_panels")
    .update(update)
    .eq("user_id", user.id)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// Remove a panel entirely: DB row + stored PDF.
export async function DELETE(request: Request) {
  const user = await getHealthActor();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: panel } = await admin
    .from("blood_panels")
    .select("id, file_ref")
    .eq("user_id", user.id)
    .eq("id", id)
    .single();
  if (!panel) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (panel.file_ref) {
    await admin.storage.from("health-docs").remove([panel.file_ref]);
  }
  const { error } = await admin.from("blood_panels").delete().eq("id", panel.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
