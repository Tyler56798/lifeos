import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import { plaidClient, syncAllItems } from "@/lib/plaid";

export const maxDuration = 120;

// DELETE { id }: disconnect one institution — tells Plaid to drop the item,
// then removes the plaid_items row (its accounts cascade, so the balances
// leave net worth until it is connected again with "+ Connect bank").
// Transactions keep their rows (account_id becomes null) so history and
// budgets are untouched.
export async function DELETE(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin
    .from("plaid_items")
    .select("id, access_token_enc, institution_name")
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();
  if (!item) return NextResponse.json({ error: "Institution not found" }, { status: 404 });

  let plaidRemoved = false;
  try {
    await plaidClient().itemRemove({ access_token: decryptSecret(item.access_token_enc) });
    plaidRemoved = true;
  } catch (err) {
    // A dead item (login required / revoked) may refuse removal — still drop it locally.
    console.warn("[plaid] itemRemove failed", item.institution_name, err);
  }
  const { error } = await admin.from("plaid_items").delete().eq("id", item.id).eq("user_id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, institution: item.institution_name, plaidRemoved });
}

// POST { id }: sync just one institution (used right after a reconnect).
export async function POST(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const admin = createAdminClient();
  const results = await syncAllItems(admin, user.id, id || undefined);
  return NextResponse.json({ ok: true, results });
}
