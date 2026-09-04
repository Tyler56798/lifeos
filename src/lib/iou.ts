import type { SupabaseClient } from "@supabase/supabase-js";

// IOUs (2026-09-04 redesign): who owes the owner money is DERIVED from
// transactions, never stored as a running balance.
//   * A charge filed under a party's chargeCategory is fronted in full (or,
//     when split, the others' portion). It still counts as the owner's expense
//     the month it happens.
//   * A repayment inflow filed under repayCategory reduces that month's
//     expenses. It never "matches" a charge: the owner clicks Paid on the item.
//   * accounts."<Party> owe me".current_value mirrors the unsettled sum so net
//     worth includes it; recomputeIouBalances keeps it in step.
export type IouParty = "parents" | "friends";

export const IOU_PARTIES: Record<
  IouParty,
  { account: string; chargeCategory: string; repayCategory: string; label: string }
> = {
  parents: {
    account: "Parents owe me",
    chargeCategory: "Parents owe me",
    repayCategory: "Parents payback",
    label: "Parents",
  },
  friends: {
    account: "Friends owe me",
    chargeCategory: "Friends owe me",
    repayCategory: "Friends payback",
    label: "Friends",
  },
};

const PARTY_ENTRIES = Object.entries(IOU_PARTIES) as [IouParty, (typeof IOU_PARTIES)[IouParty]][];

export const IOU_CHARGE_CATEGORIES = new Set(PARTY_ENTRIES.map(([, p]) => p.chargeCategory));
export const IOU_REPAY_CATEGORIES = new Set(PARTY_ENTRIES.map(([, p]) => p.repayCategory));
export const IOU_CATEGORIES = new Set([...IOU_CHARGE_CATEGORIES, ...IOU_REPAY_CATEGORIES]);

export type Alloc = { name: string; amount: number; settled?: boolean };

export type IouTxRow = {
  id: string;
  date: string;
  merchant: string | null;
  name: string | null;
  amount: number | string;
  my_share: number | string | null;
  split_allocations: Alloc[] | null;
  budget_category: string | null;
  iou_settled_at: string | null;
};

export type IouItem = {
  id: string;
  date: string;
  label: string;
  amount: number; // full charge
  owed: number; // still owed to the owner
  party: IouParty;
  people: { name: string; amount: number }[]; // unsettled named allocations
};

export const IOU_SELECT =
  "id, date, merchant, name, amount, my_share, split_allocations, budget_category, iou_settled_at";

function unsettled(allocs: Alloc[] | null | undefined): Alloc[] {
  return (allocs ?? []).filter((a) => !a.settled && Number(a.amount) > 0);
}

export function partyOf(t: IouTxRow): IouParty | null {
  if (Number(t.amount) <= 0 || t.iou_settled_at) return null;
  for (const [party, cfg] of PARTY_ENTRIES) {
    if (t.budget_category === cfg.chargeCategory) return party;
  }
  // A split on any other category: the others' share is a friends IOU.
  if (unsettled(t.split_allocations).length) return "friends";
  if (t.my_share != null && Number(t.my_share) < Number(t.amount)) return "friends";
  return null;
}

export function owedOn(t: IouTxRow): number {
  const open = unsettled(t.split_allocations);
  if (open.length) return round2(open.reduce((s, a) => s + Number(a.amount), 0));
  if (t.split_allocations?.length) return 0; // every named share settled
  const amt = Number(t.amount);
  if (t.my_share == null) return round2(amt);
  return round2(Math.max(0, amt - Number(t.my_share)));
}

export function toIouItem(t: IouTxRow): IouItem | null {
  const party = partyOf(t);
  if (!party) return null;
  const owed = owedOn(t);
  if (owed <= 0) return null;
  return {
    id: t.id,
    date: String(t.date),
    label: t.merchant ?? t.name ?? "Unknown",
    amount: Number(t.amount),
    owed,
    party,
    people: unsettled(t.split_allocations).map((a) => ({ name: a.name, amount: Number(a.amount) })),
  };
}

// Works with the RLS user client or the admin client (always filters user_id).
export async function loadIouItems(client: SupabaseClient, userId: string): Promise<IouItem[]> {
  const chargeCats = [...IOU_CHARGE_CATEGORIES].map((c) => `"${c}"`).join(",");
  const { data } = await client
    .from("transactions")
    .select(IOU_SELECT)
    .eq("user_id", userId)
    .gt("amount", 0)
    .is("iou_settled_at", null)
    .or(`budget_category.in.(${chargeCats}),split_allocations.not.is.null,my_share.not.is.null`)
    .order("date", { ascending: false });
  return ((data ?? []) as IouTxRow[]).map(toIouItem).filter((i): i is IouItem => i !== null);
}

export function iouTotals(items: IouItem[]): Record<IouParty, number> {
  const totals: Record<IouParty, number> = { parents: 0, friends: 0 };
  for (const i of items) totals[i.party] = round2(totals[i.party] + i.owed);
  return totals;
}

// Bring the "<Party> owe me" account balances in line with the unsettled items
// (snapshotting the change so the per-account history stays continuous).
export async function recomputeIouBalances(admin: SupabaseClient, userId: string) {
  const items = await loadIouItems(admin, userId);
  const totals = iouTotals(items);
  for (const [party, cfg] of PARTY_ENTRIES) {
    const { data: acct } = await admin
      .from("accounts")
      .select("id, current_value")
      .eq("user_id", userId)
      .eq("name", cfg.account)
      .maybeSingle();
    if (!acct) continue;
    const target = totals[party];
    if (Math.abs(Number(acct.current_value) - target) < 0.005) continue;
    await admin
      .from("accounts")
      .update({ current_value: target, last_updated: new Date().toISOString() })
      .eq("id", acct.id);
    await admin.from("account_snapshots").insert({ user_id: userId, account_id: acct.id, value: target });
  }
  return totals;
}

function round2(n: number) {
  return Number(n.toFixed(2));
}
