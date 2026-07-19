import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { matchRefunds } from "@/lib/plaid";

// "Plan to refund" — flags the charge, opens a high-priority task, and
// immediately tries to match an already-synced credit.
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const admin = createAdminClient();
  // Guard: already flagged → don't create a duplicate task
  const { data: existing } = await admin
    .from("transactions")
    .select("refund_status")
    .eq("user_id", user.id)
    .eq("id", id)
    .single();
  if (existing?.refund_status) {
    return NextResponse.json({ ok: true, already: existing.refund_status });
  }

  const { data: tx, error } = await admin
    .from("transactions")
    .update({ refund_status: "pending" })
    .eq("user_id", user.id)
    .eq("id", id)
    .select("merchant, name, amount")
    .single();
  if (error || !tx) {
    return NextResponse.json({ error: error?.message ?? "not found" }, { status: 500 });
  }

  const label = tx.merchant ?? tx.name ?? "charge";
  await admin.from("tasks").insert({
    user_id: user.id,
    title: `Get refund: ${label} ($${Math.abs(Number(tx.amount)).toFixed(2)})`,
    reason: "Marked plan-to-refund from the transactions page",
    priority: "high",
  });

  await matchRefunds(admin, user.id);
  return NextResponse.json({ ok: true });
}
