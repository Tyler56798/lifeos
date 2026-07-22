import { NextResponse } from "next/server";
import { CountryCode, Products } from "plaid";
import { getRealOwner } from "@/lib/auth";
import { plaidClient } from "@/lib/plaid";

// Creates a Plaid Link token to open the Link widget in the browser.
export async function POST() {
  const user = await getRealOwner();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) {
    return NextResponse.json({ error: "Plaid keys not configured" }, { status: 500 });
  }

  try {
    const { data } = await plaidClient().linkTokenCreate({
      user: { client_user_id: user.id },
      client_name: "LifeOS",
      language: "en",
      country_codes: [CountryCode.Us],
      products: [Products.Transactions],
      required_if_supported_products: [Products.Liabilities, Products.Investments],
    });
    return NextResponse.json({ link_token: data.link_token });
  } catch (err) {
    const detail =
      (err as { response?: { data?: { error_message?: string } } })?.response?.data
        ?.error_message ?? "Plaid link token creation failed";
    return NextResponse.json({ error: detail }, { status: 502 });
  }
}
