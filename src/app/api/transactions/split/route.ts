import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Split a charge N ways: my share gets expensed under the chosen category,
// the friends' remainder lands in the 'Friends owe me' receivable.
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
  if (!id || !Number.isInteger(ways) || ways < 2 || ways > 12 || category === undefined) {
    return NextResponse.json(
      { error: "id, ways (2–12), and budget_category required" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: tx } = await admin
    .from("transactions")
    .select("id, plaid_transaction_id, amount, merchant, name")
    .eq("user_id", user.id)
    .eq("id", id)
    .single();
  if (!tx || Number(tx.amount) <= 0) {
    return NextResponse.json({ error: "Transaction not found or not an outflow" }, { status: 400 });
  }

  const amount = Number(tx.amount);
  const myShare = Number((amount / ways).toFixed(2));
  const friendsPortion = Number((amount - myShare).toFixed(2));

  const { error: txErr } = await admin
    .from("transactions")
    .update({ budget_category: category, my_share: myShare, reviewed: true })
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
    if (!applied.has(tx.plaid_transaction_id)) {
      applied.add(tx.plaid_transaction_id);
      const newValue = Number(recv.current_value) + friendsPortion;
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
