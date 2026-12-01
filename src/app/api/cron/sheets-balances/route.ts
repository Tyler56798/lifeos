import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runSheetBalances } from "@/lib/sheets-jobs";

export const maxDuration = 300;

// Daily morning refresh (vercel.json "5 12 * * *" = 7:05 ET in winter; the
// Vercel Hobby plan allows only daily crons — owner chose daily-only on
// 2026-12-01). Pushes cached (free) Plaid balances to the Finance sheet's
// Balances tab (and refreshes LifeOS's own balances) and retries any queued
// transaction deltas. Skips 0:00–6:59 ET. Never uses the billed realtime call.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const hourET = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(
      new Date()
    )
  );
  if (hourET < 7) return NextResponse.json({ ok: true, skipped: `quiet hours (${hourET}:00 ET)` });

  const admin = createAdminClient();
  const { data: items } = await admin.from("plaid_items").select("user_id").limit(1);
  if (!items?.length) return NextResponse.json({ ok: true, results: [] });

  try {
    const result = await runSheetBalances(admin, items[0].user_id, { mode: "cached" });
    console.log("[sheets] hourly:", JSON.stringify({ ...result }));
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[sheets] hourly failed: ${message}`);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
