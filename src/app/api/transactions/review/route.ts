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
  const { data: tx, error } = await admin
    .from("transactions")
    .update({ budget_category: category, reviewed: true })
    .eq("user_id", user.id)
    .eq("id", id)
    .select("plaid_transaction_id, merchant, name, amount, date")
    .single();
  if (error || !tx) {
    return NextResponse.json({ error: error?.message ?? "not found" }, { status: 500 });
  }

  // Learn the merchant → category rule so future syncs categorize automatically
  const matcher = (tx.merchant ?? tx.name ?? "").toLowerCase().trim();
  if (matcher) {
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
      await admin.from("income_events").upsert(
        {
          user_id: user.id,
          date: tx.date,
          amount: Math.abs(Number(tx.amount)),
          source: `${category}: ${tx.merchant ?? tx.name ?? "unknown"}`,
          plaid_transaction_id: tx.plaid_transaction_id,
        },
        { onConflict: "plaid_transaction_id", ignoreDuplicates: true }
      );
    }
  }

  return NextResponse.json({ ok: true });
}
