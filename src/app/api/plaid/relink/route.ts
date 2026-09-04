import { NextResponse } from "next/server";
import { CountryCode } from "plaid";
import { getRealOwner } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";
import { plaidClient } from "@/lib/plaid";

// Plaid Link "update mode": re-authenticate an existing item (e.g. Vanguard
// after ITEM_LOGIN_REQUIRED) without creating a new one — accounts, history,
// and the transactions cursor all stay. Body: { id } (plaid_items.id).
export async function POST(request: Request) {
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

  try {
    const { data } = await plaidClient().linkTokenCreate({
      user: { client_user_id: user.id },
      client_name: "LifeOS",
      language: "en",
      country_codes: [CountryCode.Us],
      access_token: decryptSecret(item.access_token_enc),
      // Lets the owner re-pick accounts: Vanguard came back NO_ACCOUNTS
      // (consent/selection lost), which plain re-auth does not repair.
      update: { account_selection_enabled: true },
    });
    return NextResponse.json({ link_token: data.link_token, institution: item.institution_name });
  } catch (err) {
    const detail =
      (err as { response?: { data?: { error_message?: string } } })?.response?.data
        ?.error_message ?? "Plaid link token creation failed";
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
