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
  // Fetch pre-update state (splits need the old my_share for receivable math)
  const { data: before } = await admin
    .from("transactions")
    .select("my_share, split_allocations")
    .eq("user_id", user.id)
    .eq("id", id)
    .single();
  const { data: tx, error } = await admin
    .from("transactions")
    // A plain recategorization dissolves any prior split
    .update({ budget_category: category, reviewed: true, my_share: null, split_allocations: null })
    .eq("user_id", user.id)
    .eq("id", id)
    .select("plaid_transaction_id, merchant, name, amount, date")
    .single();
  if (error || !tx) {
    return NextResponse.json({ error: error?.message ?? "not found" }, { status: 500 });
  }

  // Learn the merchant → category rule so future syncs categorize automatically.
  // IOU categories are one-off decisions, never rules: a rule hit at sync time
  // marks the transaction reviewed WITHOUT the receivable/payable side effects,
  // so a "walmart → Friends owe me" rule would silently drop future Walmart
  // charges from both the budget and the tab.
  const { RECEIVABLES, PAYABLES } = await import("@/lib/plaid");
  const iouCategories = new Set(
    [
      ...RECEIVABLES.flatMap((r) => [r.chargeCategory, r.repayCategory]),
      ...PAYABLES.map((p) => p.repayCategory),
    ]
  );
  const matcher = (tx.merchant ?? tx.name ?? "").toLowerCase().trim();
  if (matcher && !(category && iouCategories.has(category))) {
    await admin
      .from("category_rules")
      .upsert(
        { user_id: user.id, matcher, budget_category: category },
        { onConflict: "user_id,matcher" }
      );
  }

  // Inflows categorized as income-behavior categories (Flipping income)
  // auto-log an income event, deduped on the transaction.
  if (category && Number(tx.amount) < 0) {
    const { data: cat } = await admin
      .from("budgets")
      .select("behavior")
      .eq("user_id", user.id)
      .eq("category", category)
      .single();
    if (cat?.behavior === "income") {
      // Overwrite (not ignore) so re-categorizing after an income split
      // restores the event to the full amount.
      await admin.from("income_events").upsert(
        {
          user_id: user.id,
          date: tx.date,
          amount: Math.abs(Number(tx.amount)),
          source: `${category}: ${tx.merchant ?? tx.name ?? "unknown"}`,
          plaid_transaction_id: tx.plaid_transaction_id,
        },
        { onConflict: "plaid_transaction_id" }
      );
    }
  }

  // Student loan payment: apply the amortization step (month-guarded, so the
  // cron and this path can't double-apply).
  if (category === "Student loan payment" && Number(tx.amount) > 0) {
    const { applyStudentLoanPayment } = await import("@/lib/plaid");
    await applyStudentLoanPayment(admin, user.id, Number(tx.amount), tx.date);
  }

  // Payable (roommate): un-splitting a shared income inflow backs his cut out;
  // manually marking an outgoing Zelle as 'Roommate payback' pays it down.
  for (const cfg of PAYABLES) {
    const { data: pay } = await admin
      .from("accounts")
      .select("id, current_value, metadata")
      .eq("user_id", user.id)
      .eq("name", cfg.account)
      .maybeSingle();
    if (!pay) continue;

    const meta = (pay.metadata ?? {}) as { applied?: string[] } & Record<string, unknown>;
    const applied = new Set(meta.applied ?? []);
    const txKey = tx.plaid_transaction_id;
    const amt = Number(tx.amount);
    let newValue: number | null = null;

    if (applied.has(txKey)) {
      // This inflow's split was dissolved by the plain recategorization —
      // remove the roommate's portion (|amount| − |old my_share|).
      const owedPortion = Math.abs(amt) - Math.abs(Number(before?.my_share ?? 0));
      applied.delete(txKey);
      newValue = Math.max(0, Number(pay.current_value) - owedPortion);
    } else if (category === cfg.repayCategory && amt > 0) {
      newValue = Math.max(0, Number(pay.current_value) - amt);
    }

    if (newValue !== null) {
      await admin
        .from("accounts")
        .update({
          current_value: newValue,
          last_updated: new Date().toISOString(),
          metadata: { ...meta, applied: [...applied] },
        })
        .eq("id", pay.id);
      await admin
        .from("account_snapshots")
        .insert({ user_id: user.id, account_id: pay.id, value: newValue });
    }
  }

  // Receivables (parents, friends): fronted charges add to the matching
  // "... owe me" account; repayment inflows (or un-marking) subtract.
  // Idempotent via metadata.applied.
  for (const cfg of RECEIVABLES) {
    const { data: recv } = await admin
      .from("accounts")
      .select("id, current_value, metadata")
      .eq("user_id", user.id)
      .eq("name", cfg.account)
      .maybeSingle();
    if (!recv) continue;

    const meta = (recv.metadata ?? {}) as { applied?: string[] } & Record<string, unknown>;
    const applied = new Set(meta.applied ?? []);
    const txKey = tx.plaid_transaction_id;
    const amt = Number(tx.amount);
    let newValue: number | null = null;

    if (category === cfg.chargeCategory && amt > 0 && !applied.has(txKey)) {
      applied.add(txKey);
      newValue = Number(recv.current_value) + amt;
    } else if (category === cfg.chargeCategory && amt > 0 && before?.my_share != null) {
      // Unsplit of a fronted charge: my old share goes back onto the tab.
      newValue = Number(recv.current_value) + Number(before.my_share);
    } else if (category !== cfg.chargeCategory && applied.has(txKey)) {
      // Subtract what was actually still owed: the unsettled allocations when
      // the split was named (settled portions already left the tab), else the
      // full amount or the friends' portion (amount − old my_share).
      const oldAllocs = (before?.split_allocations ?? null) as
        | { amount: number; settled?: boolean }[]
        | null;
      const owedPortion = oldAllocs?.length
        ? oldAllocs.reduce((s, a) => s + (a.settled ? 0 : Number(a.amount)), 0)
        : amt - Number(before?.my_share ?? 0);
      applied.delete(txKey);
      newValue = Math.max(0, Number(recv.current_value) - owedPortion);
    } else if (category === cfg.repayCategory && amt < 0) {
      // Their Venmo/Zelle marked manually as payback — treat as repayment
      newValue = Math.max(0, Number(recv.current_value) - Math.abs(amt));
    }

    if (newValue !== null) {
      await admin
        .from("accounts")
        .update({
          current_value: newValue,
          last_updated: new Date().toISOString(),
          metadata: { ...meta, applied: [...applied] },
        })
        .eq("id", recv.id);
      await admin
        .from("account_snapshots")
        .insert({ user_id: user.id, account_id: recv.id, value: newValue });
    }
  }

  return NextResponse.json({ ok: true });
}
