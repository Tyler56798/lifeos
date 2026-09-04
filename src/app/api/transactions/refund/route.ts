import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { matchRefunds } from "@/lib/plaid";
import { recomputeRefundsPending } from "@/lib/refunds";

// Refund lifecycle for one charge. Body: { id, action? }
//   flag (default) — "Plan to refund": pending, opens a high-priority task,
//                    tries to match an already-synced credit
//   received       — the money came back (credit didn't auto-match)
//   cancel         — not getting it back: counts as a normal expense again
// The derived "Refunds pending" asset is recomputed after every change.
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const action = (body?.action as string | undefined) ?? "flag";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: tx } = await admin
    .from("transactions")
    .select("id, merchant, name, amount, refund_status, budget_category")
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();
  if (!tx) return NextResponse.json({ error: "not found" }, { status: 404 });
  const label = tx.merchant ?? tx.name ?? "charge";
  const title = `Get refund: ${label} ($${Math.abs(Number(tx.amount)).toFixed(2)})`;

  if (action === "received") {
    await admin
      .from("transactions")
      .update({ refund_status: "refunded", budget_category: "Refund", reviewed: true })
      .eq("id", id);
    await closeTask(admin, user.id, title);
  } else if (action === "cancel") {
    // Back to a plain expense; if it was filed as "Refund" drop it to
    // uncategorized so the reviewer asks what it really was.
    await admin
      .from("transactions")
      .update({
        refund_status: "cancelled",
        budget_category: tx.budget_category === "Refund" ? null : tx.budget_category,
        reviewed: tx.budget_category !== "Refund",
      })
      .eq("id", id);
    await closeTask(admin, user.id, title);
  } else {
    if (tx.refund_status !== "pending") {
      await admin.from("transactions").update({ refund_status: "pending" }).eq("id", id);
      const { data: openTask } = await admin
        .from("tasks")
        .select("id")
        .eq("user_id", user.id)
        .neq("status", "done")
        .eq("title", title)
        .maybeSingle();
      if (!openTask) {
        await admin.from("tasks").insert({
          user_id: user.id,
          title,
          reason: "Marked plan-to-refund from the transactions page",
          priority: "high",
        });
      }
    }
    await matchRefunds(admin, user.id);
  }

  const total = await recomputeRefundsPending(admin, user.id);
  return NextResponse.json({ ok: true, refunds_pending: total });
}

async function closeTask(admin: ReturnType<typeof createAdminClient>, userId: string, title: string) {
  await admin
    .from("tasks")
    .update({ status: "done", completed_at: new Date().toISOString() })
    .eq("user_id", userId)
    .neq("status", "done")
    .eq("title", title);
}
