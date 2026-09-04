import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  IOU_PARTIES,
  IOU_SELECT,
  loadIouItems,
  recomputeIouBalances,
  type Alloc,
  type IouParty,
  type IouTxRow,
} from "@/lib/iou";

// Manual IOU clearing. Bodies:
//   { id }                     — this charge is fully paid back
//   { id, person }             — one named share on a split charge is paid
//   { party: "parents"|"friends" } — everything that party owes is paid
//   { id, undo: true }         — reopen a charge marked paid by mistake
// No amount matching anywhere: the owner knows when they were paid.
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const person = typeof body?.person === "string" ? body.person.trim() : "";
  const party = body?.party as IouParty | undefined;
  const undo = body?.undo === true;
  const admin = createAdminClient();
  const now = new Date().toISOString();

  if (party && !id) {
    if (!(party in IOU_PARTIES)) {
      return NextResponse.json({ error: "unknown party" }, { status: 400 });
    }
    const items = (await loadIouItems(admin, user.id)).filter((i) => i.party === party);
    for (const item of items) await settleWhole(admin, user.id, item.id, now);
    const totals = await recomputeIouBalances(admin, user.id);
    return NextResponse.json({ ok: true, settled: items.length, totals });
  }

  if (!id) return NextResponse.json({ error: "id or party required" }, { status: 400 });

  const { data: tx } = await admin
    .from("transactions")
    .select(IOU_SELECT)
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();
  if (!tx) return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
  const row = tx as IouTxRow;

  if (undo) {
    const allocs = (row.split_allocations ?? null) as Alloc[] | null;
    await admin
      .from("transactions")
      .update({
        iou_settled_at: null,
        split_allocations: allocs?.length ? allocs.map((a) => ({ ...a, settled: false })) : allocs,
      })
      .eq("id", id);
  } else if (person) {
    const allocs = ((row.split_allocations ?? []) as Alloc[]).map((a) =>
      a.name === person ? { ...a, settled: true } : a
    );
    const allDone = allocs.every((a) => a.settled);
    await admin
      .from("transactions")
      .update({ split_allocations: allocs, iou_settled_at: allDone ? now : null })
      .eq("id", id);
  } else {
    await settleWhole(admin, user.id, id, now);
  }

  const totals = await recomputeIouBalances(admin, user.id);
  return NextResponse.json({ ok: true, totals });
}

async function settleWhole(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  id: string,
  now: string
) {
  const { data: tx } = await admin
    .from("transactions")
    .select("split_allocations")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  const allocs = (tx?.split_allocations ?? null) as Alloc[] | null;
  await admin
    .from("transactions")
    .update({
      iou_settled_at: now,
      split_allocations: allocs?.length ? allocs.map((a) => ({ ...a, settled: true })) : allocs,
    })
    .eq("user_id", userId)
    .eq("id", id);
}
