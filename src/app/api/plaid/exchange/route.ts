import { NextResponse } from "next/server";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptSecret } from "@/lib/crypto";
import { plaidClient, syncItemBalances, syncItemTransactions, type PlaidItemRow } from "@/lib/plaid";

export const maxDuration = 60;

// After Link succeeds: exchange public_token, store encrypted access token,
// create the linked accounts, and run a first sync.
export async function POST(request: Request) {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const publicToken = typeof body?.public_token === "string" ? body.public_token : "";
  const institution =
    typeof body?.institution === "string" ? body.institution.slice(0, 100) : null;
  if (!publicToken) {
    return NextResponse.json({ error: "public_token required" }, { status: 400 });
  }

  const client = plaidClient();
  try {
    const { data: exchange } = await client.itemPublicTokenExchange({
      public_token: publicToken,
    });

    const admin = createAdminClient();
    const { data: itemRow, error } = await admin
      .from("plaid_items")
      .upsert(
        {
          user_id: user.id,
          item_id: exchange.item_id,
          institution_name: institution,
          access_token_enc: encryptSecret(exchange.access_token),
        },
        { onConflict: "item_id" }
      )
      .select("id, user_id, item_id, institution_name, access_token_enc, sync_cursor")
      .single();
    if (error || !itemRow) {
      return NextResponse.json({ error: error?.message ?? "insert failed" }, { status: 500 });
    }

    const accounts = await syncItemBalances(admin, itemRow as PlaidItemRow);
    const transactions = await syncItemTransactions(admin, itemRow as PlaidItemRow);
    return NextResponse.json({ ok: true, institution, accounts, transactions });
  } catch (err) {
    const detail =
      (err as { response?: { data?: { error_message?: string } } })?.response?.data
        ?.error_message ?? "Plaid exchange failed";
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
