import { NextResponse } from "next/server";
import { getOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

// Mark a flipping-inventory item as sold: zeroes its account.
export async function POST(request: Request) {
  const user = await getOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const accountId = typeof body?.account_id === "string" ? body.account_id : "";
  if (!accountId) return NextResponse.json({ error: "account_id required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: acct } = await admin
    .from("accounts")
    .select("id, name, source, current_value")
    .eq("user_id", user.id)
    .eq("id", accountId)
    .single();
  if (!acct || acct.source !== "manual" || !acct.name.startsWith("Flipping:")) {
    return NextResponse.json({ error: "Not a flipping-inventory account" }, { status: 400 });
  }

  await admin
    .from("accounts")
    .update({ current_value: 0, last_updated: new Date().toISOString() })
    .eq("id", acct.id);
  await admin
    .from("account_snapshots")
    .insert({ user_id: user.id, account_id: acct.id, value: 0 });

  return NextResponse.json({ ok: true, sold: acct.name, was: acct.current_value });
}
