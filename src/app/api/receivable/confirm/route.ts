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
    pending_clear?: { tx_id: string; person?: string; portion?: number };
    applied?: string[];
    cleared_txs?: string[];
    ignored_txs?: string[];
  } & Record<string, unknown>;
  if (!recv || !meta.pending_clear) {
    return NextResponse.json({ error: "Nothing pending" }, { status: 400 });
  }
  const txId = meta.pending_clear.tx_id;
  const person = meta.pending_clear.person;
  const portion = Number(meta.pending_clear.portion ?? 0);

  if (action === "approve" && person && portion > 0 && portion < Number(recv.current_value)) {
    // One person settled their share: subtract their portion, mark their
    // allocation entries settled, and drop fully-settled charges off the tab.
    const applied = meta.applied ?? [];
    let keptApplied = applied;
    if (applied.length) {
      const { data: appliedTxs } = await admin
        .from("transactions")
        .select("id, plaid_transaction_id, split_allocations")
        .in("plaid_transaction_id", applied);
      const fullySettled = new Set<string>();
      for (const t of appliedTxs ?? []) {
        const allocs = (t.split_allocations ?? null) as
          | { name: string; amount: number; settled?: boolean }[]
          | null;
        if (!allocs?.length || !allocs.some((a) => a.name === person && !a.settled)) continue;
        const updated = allocs.map((a) => (a.name === person ? { ...a, settled: true } : a));
        await admin.from("transactions").update({ split_allocations: updated }).eq("id", t.id);
        if (updated.every((a) => a.settled)) fullySettled.add(t.plaid_transaction_id);
      }
      keptApplied = applied.filter((id) => !fullySettled.has(id));
    }
    const newValue = Math.max(0, Number((Number(recv.current_value) - portion).toFixed(2)));
    await admin
      .from("accounts")
      .update({
        current_value: newValue,
        last_updated: new Date().toISOString(),
        metadata: {
          ...meta,
          applied: keptApplied,
          cleared_txs: [...(meta.cleared_txs ?? []), txId],
          pending_clear: undefined,
        },
      })
      .eq("id", recv.id);
    await admin
      .from("account_snapshots")
      .insert({ user_id: user.id, account_id: recv.id, value: newValue });
    await admin
      .from("transactions")
      .update({ budget_category: cfg.repayCategory, reviewed: true })
      .eq("user_id", user.id)
      .eq("plaid_transaction_id", txId);
  } else if (action === "approve") {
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
