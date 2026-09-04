import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { netWorthTotals, snapshotAsOf } from "@/lib/finance";
import { rearmRecurringEarmarks } from "@/lib/plaid";

// Daily net-worth snapshot. Runs at 04:10 UTC (00:10 ET) via vercel.json and
// records the CLOSE of the previous ET day (as_of), so a month's last snapshot
// is dated the last day of that month.
//
// The recurring rent earmark re-arms here first: at 00:10 on the 1st the
// roommates' rent money is already in checking, so the month-end close must
// carry the offsetting liability (otherwise the close reads ~$3.1k high and
// the next month's "NW change" starts from a false peak — the Sep 2026 −$1.8k).
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: userRows } = await admin.from("accounts").select("user_id");
  const userIds = [...new Set((userRows ?? []).map((r) => r.user_id as string))];
  for (const userId of userIds) {
    try {
      await rearmRecurringEarmarks(admin, userId);
    } catch (err) {
      console.error("[daily-snapshot] rearm failed", userId, err);
    }
  }

  const { data: accounts, error } = await admin
    .from("accounts")
    .select("id, user_id, type, current_value");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!accounts?.length) return NextResponse.json({ ok: true, accounts: 0 });

  const { error: snapErr } = await admin.from("account_snapshots").insert(
    accounts.map((a) => ({ user_id: a.user_id, account_id: a.id, value: a.current_value }))
  );
  if (snapErr) return NextResponse.json({ error: snapErr.message }, { status: 500 });

  // One rollup per user — the accounts table also holds the demo user's rows,
  // and a combined total would pollute the owner's trend (2026-07 incident).
  const byUser = new Map<string, typeof accounts>();
  for (const a of accounts) {
    const list = byUser.get(a.user_id) ?? [];
    list.push(a);
    byUser.set(a.user_id, list);
  }
  const asOf = snapshotAsOf(new Date());
  const rollups = [...byUser.entries()].map(([userId, rows]) => {
    const totals = netWorthTotals(rows);
    return {
      user_id: userId,
      as_of: asOf,
      total_assets: totals.totalAssets,
      total_liabilities: totals.totalLiabilities,
      net_worth: totals.netWorth,
      captured_at: new Date().toISOString(),
    };
  });
  const { error: rollupErr } = await admin
    .from("net_worth_snapshots")
    .upsert(rollups, { onConflict: "user_id,as_of" });
  if (rollupErr) return NextResponse.json({ error: rollupErr.message }, { status: 500 });

  return NextResponse.json({
    ok: true,
    as_of: asOf,
    accounts: accounts.length,
    users: rollups.length,
    netWorths: rollups.map((r) => r.net_worth),
  });
}

