import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Split a transaction N ways, or by named allocations.
// Outflow (charge): my share gets expensed under the chosen category, the
// friends' remainder lands in the 'Friends owe me' receivable. With
// allocations ([{name, amount}]) each person's portion is itemized so
// repayments can be matched and cleared per person.
// Inflow (income, e.g. couch sale on Venmo): my share counts as income, the
// rest lands in the 'I owe roommate' payable until the Zelle back reconciles.
type Allocation = { name: string; amount: number };

export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const ways = Number(body?.ways);
  const category =
    body?.budget_category === null || typeof body?.budget_category === "string"
      ? body.budget_category
      : undefined;
  const rawAllocs: unknown = body?.allocations;
  const allocations: Allocation[] | null = Array.isArray(rawAllocs)
    ? rawAllocs.map((a) => ({
        name: String((a as Allocation)?.name ?? "").trim(),
        amount: Number(((a as Allocation)?.amount as number) ?? NaN),
      }))
    : null;
  const hasWays = Number.isInteger(ways) && ways >= 2 && ways <= 12;
  const hasAllocs =
    allocations !== null &&
    allocations.length >= 1 &&
    allocations.length <= 11 &&
    allocations.every((a) => a.name.length > 0 && Number.isFinite(a.amount) && a.amount > 0);
  if (!id || (!hasWays && !hasAllocs) || category === undefined) {
    return NextResponse.json(
      { error: "id, budget_category, and either ways (2–12) or allocations [{name, amount}] required" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: tx } = await admin
    .from("transactions")
    .select("id, plaid_transaction_id, amount, merchant, name, date, my_share")
    .eq("user_id", user.id)
    .eq("id", id)
    .single();
  if (!tx || Number(tx.amount) === 0) {
    return NextResponse.json({ error: "Transaction not found" }, { status: 400 });
  }

  if (Number(tx.amount) < 0) {
    if (!hasWays) {
      return NextResponse.json(
        { error: "Named allocations are for charges; split income by ways" },
        { status: 400 }
      );
    }
    return splitIncome(admin, user.id, tx, ways, category);
  }

  const amount = Number(tx.amount);
  const allocTotal = hasAllocs
    ? Number(allocations!.reduce((s, a) => s + a.amount, 0).toFixed(2))
    : 0;
  if (hasAllocs && allocTotal > amount) {
    return NextResponse.json(
      { error: "Allocations exceed the transaction amount" },
      { status: 400 }
    );
  }
  const myShare = hasAllocs
    ? Number((amount - allocTotal).toFixed(2))
    : Number((amount / ways).toFixed(2));
  const friendsPortion = hasAllocs ? allocTotal : Number((amount - myShare).toFixed(2));

  const { error: txErr } = await admin
    .from("transactions")
    .update({
      budget_category: category,
      my_share: myShare,
      reviewed: true,
      split_allocations: hasAllocs
        ? allocations!.map((a) => ({ name: a.name, amount: Number(a.amount.toFixed(2)), settled: false }))
        : null,
    })
    .eq("id", tx.id);
  if (txErr) return NextResponse.json({ error: txErr.message }, { status: 500 });

  const { data: recv } = await admin
    .from("accounts")
    .select("id, current_value, metadata")
    .eq("user_id", user.id)
    .eq("name", "Friends owe me")
    .maybeSingle();
  if (recv) {
    const meta = (recv.metadata ?? {}) as { applied?: string[] } & Record<string, unknown>;
    const applied = new Set(meta.applied ?? []);
    // Re-splitting (or splitting a charge already fronted in full) adjusts by
    // the difference between the new friends' portion and what was applied.
    const oldPortion = applied.has(tx.plaid_transaction_id)
      ? amount - Number(tx.my_share ?? 0)
      : 0;
    const delta = Number((friendsPortion - oldPortion).toFixed(2));
    if (delta !== 0) {
      applied.add(tx.plaid_transaction_id);
      const newValue = Math.max(0, Number(recv.current_value) + delta);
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

  return NextResponse.json({ ok: true, my_share: myShare, friends_portion: friendsPortion });
}

type Admin = ReturnType<typeof createAdminClient>;
type TxRow = {
  id: string;
  plaid_transaction_id: string;
  amount: number;
  merchant: string | null;
  name: string | null;
  date: string;
  my_share: number | null;
};

// Inflow split: my_share stays sign-consistent (negative = money in). The
// income event records only my cut; the roommate's cut becomes a payable.
async function splitIncome(
  admin: Admin,
  userId: string,
  tx: TxRow,
  ways: number,
  category: string | null
) {
  const amount = Number(tx.amount); // negative
  const myShare = Number((amount / ways).toFixed(2));
  const owedPortion = Number((Math.abs(amount) - Math.abs(myShare)).toFixed(2));

  const { error: txErr } = await admin
    .from("transactions")
    .update({ budget_category: category, my_share: myShare, reviewed: true, split_allocations: null })
    .eq("id", tx.id);
  if (txErr) return NextResponse.json({ error: txErr.message }, { status: 500 });

  // If this is an income category, the event reflects only my share —
  // upsert overwrites the full-amount event a plain categorization created.
  if (category) {
    const { data: cat } = await admin
      .from("budgets")
      .select("behavior")
      .eq("user_id", userId)
      .eq("category", category)
      .single();
    if (cat?.behavior === "income") {
      await admin.from("income_events").upsert(
        {
          user_id: userId,
          date: tx.date,
          amount: Math.abs(myShare),
          source: `${category}: ${tx.merchant ?? tx.name ?? "unknown"} (split ${ways} ways)`,
          plaid_transaction_id: tx.plaid_transaction_id,
        },
        { onConflict: "plaid_transaction_id" }
      );
    }
  }

  const { data: payable } = await admin
    .from("accounts")
    .select("id, current_value, metadata")
    .eq("user_id", userId)
    .eq("name", "I owe roommate")
    .maybeSingle();
  if (payable) {
    const meta = (payable.metadata ?? {}) as { applied?: string[] } & Record<string, unknown>;
    const applied = new Set(meta.applied ?? []);
    // Re-splitting adjusts by the delta vs. the portion already applied.
    const oldPortion = applied.has(tx.plaid_transaction_id)
      ? Math.abs(amount) - Math.abs(Number(tx.my_share ?? 0))
      : 0;
    const delta = Number((owedPortion - oldPortion).toFixed(2));
    if (delta !== 0) {
      applied.add(tx.plaid_transaction_id);
      const newValue = Math.max(0, Number(payable.current_value) + delta);
      await admin
        .from("accounts")
        .update({
          current_value: newValue,
          last_updated: new Date().toISOString(),
          metadata: { ...meta, applied: [...applied] },
        })
        .eq("id", payable.id);
      await admin
        .from("account_snapshots")
        .insert({ user_id: userId, account_id: payable.id, value: newValue });
    }
  }

  return NextResponse.json({ ok: true, my_share: myShare, owe_roommate: owedPortion });
}
