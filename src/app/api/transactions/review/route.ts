import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Confirm or recategorize a transaction from the review flow.
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const category =
    body?.budget_category === null || typeof body?.budget_category === "string"
      ? body.budget_category
      : undefined;
  if (!id || category === undefined) {
    return NextResponse.json(
      { error: "id and budget_category (string or null) required" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("transactions")
    .update({ budget_category: category, reviewed: true })
    .eq("user_id", user.id)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
