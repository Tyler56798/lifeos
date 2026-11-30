import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runSheetBackfill, runSheetBalances } from "@/lib/sheets-jobs";

export const maxDuration = 300;

// Manual sheet-sync jobs, driven by scripts/sheets-sync.mjs (npm run
// sync:balances / sync:sheet-backfill). CRON_SECRET bearer only.
//   ?job=balances [&list=1] [&dry=1] [&realtime=1]
//   ?job=backfill [&dry=1] [&since=YYYY-MM-DD]
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  const flag = (k: string) => q.get(k) === "1";

  const admin = createAdminClient();
  const { data: items } = await admin.from("plaid_items").select("user_id").limit(1);
  if (!items?.length) return NextResponse.json({ ok: false, error: "no Plaid items linked" }, { status: 400 });
  const userId = items[0].user_id;

  try {
    const job = q.get("job");
    if (job === "balances") {
      const result = await runSheetBalances(admin, userId, {
        mode: flag("realtime") ? "realtime" : "cached",
        dryRun: flag("dry"),
        list: flag("list"),
      });
      return NextResponse.json({ ok: true, result });
    }
    if (job === "backfill") {
      const since = q.get("since");
      const result = await runSheetBackfill(admin, userId, {
        dryRun: flag("dry"),
        since: since && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : undefined,
      });
      return NextResponse.json({ ok: true, result });
    }
    return NextResponse.json({ ok: false, error: "job must be balances or backfill" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
