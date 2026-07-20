import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { PAYABLES, RECEIVABLES } from "@/lib/plaid";

// Approve or dismiss a detected settlement — a repayment coming in
// (parents/friends receivables) or my payment going out (roommate payable).
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== "approve" && action !== "dismiss") {
    return NextResponse.json({ error: "action must be approve or dismiss" }, { status: 400 });
  }
  const cfg =
    [...RECEIVABLES, ...PAYABLES].find((r) => r.account === body?.account) ?? RECEIVABLES[0];

  const admin = createAdminClient();
  const { data: recv } = await admin
    .from("accounts")
    .select("id, current_value, metadata")
    .eq("user_id", user.id)
    .eq("name", cfg.account)
    .maybeSingle();
  const meta = (recv?.metadata ?? {}) as {
    pending_clear?: { tx_id: string };
    cleared_txs?: string[];
    ignored_txs?: string[];
  } & Record<string, unknown>;
  if (!recv || !meta.pending_clear) {
    return NextResponse.json({ error: "Nothing pending" }, { status: 400 });
  }
  const txId = meta.pending_clear.tx_id;

  if (action === "approve") {
    await admin
      .from("accounts")
      .update({
        current_value: 0,
        last_updated: new Date().toISOString(),
        metadata: {
          ...meta,
          applied: [],
          cleared_txs: [...(meta.cleared_txs ?? []), txId],
          pending_clear: undefined,
        },
      })
      .eq("id", recv.id);
    await admin
      .from("account_snapshots")
      .insert({ user_id: user.id, account_id: recv.id, value: 0 });
    await admin
      .from("transactions")
      .update({ budget_category: cfg.repayCategory, reviewed: true })
      .eq("user_id", user.id)
      .eq("plaid_transaction_id", txId);
  } else {
    await admin
      .from("accounts")
      .update({
        metadata: {
          ...meta,
          ignored_txs: [...(meta.ignored_txs ?? []), txId],
          pending_clear: undefined,
        },
      })
      .eq("id", recv.id);
  }

  return NextResponse.json({ ok: true });
}
