import type { SupabaseClient } from "@supabase/supabase-js";

// Pending refunds (owner model, 2026-09-04): a charge the owner expects back —
// flagged with "Plan to refund" OR filed under the "Refund" category — STAYS
// an expense in its category AND becomes an asset of equal value ("Refunds
// pending", derived). When the credit posts (matchRefunds pairs it by exact
// amount on the same card / same merchant) the card balance drops, the asset
// drops, and charge + credit net to zero in the "Refund" category. Books stay
// balanced at every step; nothing is double-counted.
export const REFUNDS_ACCOUNT = "Refunds pending";
export const REFUND_CATEGORY = "Refund";

export type RefundRow = {
  id: string;
  date: string;
  merchant: string | null;
  name: string | null;
  amount: number | string;
  budget_category: string | null;
  refund_status: string | null;
};

export type PendingRefund = { id: string; date: string; label: string; amount: number };

export const REFUND_SELECT = "id, date, merchant, name, amount, budget_category, refund_status";

export function isPendingRefund(t: RefundRow): boolean {
  if (Number(t.amount) <= 0) return false;
  if (t.refund_status === "refunded" || t.refund_status === "cancelled") return false;
  return t.refund_status === "pending" || t.budget_category === REFUND_CATEGORY;
}

export async function loadPendingRefunds(client: SupabaseClient, userId: string): Promise<PendingRefund[]> {
  const { data } = await client
    .from("transactions")
    .select(REFUND_SELECT)
    .eq("user_id", userId)
    .gt("amount", 0)
    .or(`refund_status.eq.pending,budget_category.eq.${REFUND_CATEGORY}`)
    .order("date", { ascending: false });
  return ((data ?? []) as RefundRow[]).filter(isPendingRefund).map((t) => ({
    id: t.id,
    date: String(t.date),
    label: t.merchant ?? t.name ?? "charge",
    amount: Number(t.amount),
  }));
}

// Keep the derived "Refunds pending" asset equal to the open list.
export async function recomputeRefundsPending(admin: SupabaseClient, userId: string) {
  const pending = await loadPendingRefunds(admin, userId);
  const total = Number(pending.reduce((s, r) => s + r.amount, 0).toFixed(2));
  const { data: acct } = await admin
    .from("accounts")
    .select("id, current_value")
    .eq("user_id", userId)
    .eq("name", REFUNDS_ACCOUNT)
    .maybeSingle();
  if (!acct) {
    if (total === 0) return total;
    const { data: created } = await admin
      .from("accounts")
      .insert({
        user_id: userId,
        name: REFUNDS_ACCOUNT,
        type: "asset",
        source: "manual",
        current_value: total,
        is_stale_after_days: null,
        metadata: { derived: "pending refunds (lib/refunds)" },
        last_updated: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (created) await admin.from("account_snapshots").insert({ user_id: userId, account_id: created.id, value: total });
    return total;
  }
  if (Math.abs(Number(acct.current_value) - total) < 0.005) return total;
  await admin
    .from("accounts")
    .update({ current_value: total, last_updated: new Date().toISOString() })
    .eq("id", acct.id);
  await admin.from("account_snapshots").insert({ user_id: userId, account_id: acct.id, value: total });
  return total;
}
