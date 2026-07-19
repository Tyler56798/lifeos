import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncOura } from "@/lib/oura";

export const maxDuration = 60;

// Nightly Oura pull (readiness, sleep, HRV, resting HR).
export async function GET(request: Request) {
  const auth = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: rows } = await admin.from("oura_tokens").select("user_id").limit(1);
  if (!rows?.length) return NextResponse.json({ ok: true, skipped: "not connected" });

  try {
    const result = await syncOura(admin, rows[0].user_id, 7);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "oura sync failed" },
      { status: 502 }
    );
  }
}
