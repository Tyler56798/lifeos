import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncOura } from "@/lib/oura";

export const maxDuration = 300;

// Full-history Oura backfill (for accounts connected before this existed,
// or to re-pull everything).
export async function POST() {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  try {
    const result = await syncOura(admin, user.id, 3650);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "backfill failed" },
      { status: 502 }
    );
  }
}
