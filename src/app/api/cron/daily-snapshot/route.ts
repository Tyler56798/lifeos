import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { netWorthTotals } from "@/lib/finance";

// Daily net-worth snapshot. Scheduled ~midnight America/New_York via vercel.json.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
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
  const rollups = [...byUser.entries()].map(([userId, rows]) => {
    const totals = netWorthTotals(rows);
    return {
      user_id: userId,
      total_assets: totals.totalAssets,
      total_liabilities: totals.totalLiabilities,
      net_worth: totals.netWorth,
    };
  });
  const { error: rollupErr } = await admin.from("net_worth_snapshots").insert(rollups);
  if (rollupErr) return NextResponse.json({ error: rollupErr.message }, { status: 500 });

  return NextResponse.json({
    ok: true,
    accounts: accounts.length,
    users: rollups.length,
    netWorths: rollups.map((r) => r.net_worth),
  });
}
