import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAllItems } from "@/lib/plaid";

export const maxDuration = 120;

// On-demand sync of all linked institutions (dashboard button / chat tool).
export async function POST() {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const results = await syncAllItems(admin, user.id);
  return NextResponse.json({ ok: true, results });
}
