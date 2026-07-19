import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllItems } from "@/lib/plaid";

export const maxDuration = 120;

// Nightly Plaid sync — runs just before the daily net-worth snapshot so the
// snapshot captures fresh balances.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: items } = await admin.from("plaid_items").select("user_id").limit(1);
  if (!items?.length) return NextResponse.json({ ok: true, results: [] });

  const results = await syncAllItems(admin, items[0].user_id);
  return NextResponse.json({ ok: true, results });
}
