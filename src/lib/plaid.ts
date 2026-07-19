import "server-only";
import { Configuration, PlaidApi, PlaidEnvironments, type Transaction } from "plaid";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret } from "@/lib/crypto";

export function plaidClient() {
  const env = process.env.PLAID_ENV ?? "production";
  return new PlaidApi(
    new Configuration({
      basePath: PlaidEnvironments[env],
      baseOptions: {
        headers: {
          "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID!,
          "PLAID-SECRET": process.env.PLAID_SECRET!,
        },
      },
    })
  );
}

// Map Plaid account type/subtype → our accounts.type
export function accountKind(type: string): "asset" | "liability" {
  return type === "credit" || type === "loan" ? "liability" : "asset";
}

// Map Plaid personal_finance_category.primary → our budget category.
// Deliberately narrow: unmapped spend shows as "Other" and never counts
// against a budget. Gas/transport intentionally unmapped (flipping expense).
const BUDGET_MAP: Record<string, string> = {
  FOOD_AND_DRINK: "Food",
  RENT_AND_UTILITIES: "Rent",
  ENTERTAINMENT: "Subscriptions",
};

export function budgetCategoryFor(plaidPrimary: string | null | undefined): string | null {
  if (!plaidPrimary) return null;
  return BUDGET_MAP[plaidPrimary] ?? null;
}

type Admin = ReturnType<typeof createAdminClient>;

export type PlaidItemRow = {
  id: string;
  user_id: string;
  item_id: string;
  institution_name: string | null;
  access_token_enc: string;
  sync_cursor: string | null;
};

// Pull current balances for one item and update the linked accounts rows.
export async function syncItemBalances(admin: Admin, item: PlaidItemRow) {
  const client = plaidClient();
  const accessToken = decryptSecret(item.access_token_enc);
  const { data } = await client.accountsBalanceGet({ access_token: accessToken });

  for (const acct of data.accounts) {
    // Liabilities report positive balances; store the absolute owed amount.
    const value = Math.abs(acct.balances.current ?? 0);
    // Include last-4 so same-named accounts (Chase's three "CREDIT CARD"s)
    // don't collide on the unique (user_id, name) constraint.
    const name = `${item.institution_name ?? "Bank"}: ${acct.name}${acct.mask ? ` ••${acct.mask}` : ""}`;
    const { error } = await admin.from("accounts").upsert(
      {
        user_id: item.user_id,
        name,
        type: accountKind(acct.type),
        source: "plaid",
        current_value: value,
        plaid_item_id: item.id,
        plaid_account_id: acct.account_id,
        is_stale_after_days: null,
        last_updated: new Date().toISOString(),
      },
      { onConflict: "plaid_account_id" }
    );
    if (error) {
      throw new Error(`Balance write failed for ${name}: ${error.message}`);
    }
  }
  return data.accounts.length;
}

// Incremental transactions sync for one item (Plaid /transactions/sync).
export async function syncItemTransactions(admin: Admin, item: PlaidItemRow) {
  const client = plaidClient();
  const accessToken = decryptSecret(item.access_token_enc);
  let cursor = item.sync_cursor ?? undefined;
  let added = 0;
  let hasMore = true;

  // Map plaid_account_id -> our account uuid
  const { data: accts } = await admin
    .from("accounts")
    .select("id, plaid_account_id")
    .eq("plaid_item_id", item.id);
  const acctMap = new Map((accts ?? []).map((a) => [a.plaid_account_id, a.id]));

  while (hasMore) {
    const { data } = await client.transactionsSync({
      access_token: accessToken,
      cursor,
      count: 500,
    });

    const upsertRows = [...data.added, ...data.modified].map((t: Transaction) => ({
      user_id: item.user_id,
      account_id: acctMap.get(t.account_id) ?? null,
      plaid_transaction_id: t.transaction_id,
      date: t.date,
      name: t.name,
      merchant: t.merchant_name ?? null,
      amount: t.amount,
      plaid_category: t.personal_finance_category?.primary ?? null,
      budget_category: budgetCategoryFor(t.personal_finance_category?.primary),
      pending: t.pending,
    }));
    if (upsertRows.length) {
      await admin.from("transactions").upsert(upsertRows, { onConflict: "plaid_transaction_id" });
      added += data.added.length;
    }

    // Auto-log the parental allowance: incoming Zelle of ~$2,166 (Plaid
    // reports inflows as negative amounts). Deduped on the transaction id.
    for (const t of data.added) {
      const label = `${t.name ?? ""} ${t.merchant_name ?? ""}`.toLowerCase();
      const inflow = -t.amount; // positive when money came in
      if (label.includes("zelle") && Math.abs(inflow - 2166) < 1) {
        await admin.from("income_events").upsert(
          {
            user_id: item.user_id,
            date: t.date,
            amount: inflow,
            source: "allowance (auto-detected Zelle)",
            plaid_transaction_id: t.transaction_id,
          },
          { onConflict: "plaid_transaction_id", ignoreDuplicates: true }
        );
      }
    }
    if (data.removed.length) {
      await admin
        .from("transactions")
        .delete()
        .in("plaid_transaction_id", data.removed.map((r) => r.transaction_id));
    }

    cursor = data.next_cursor;
    hasMore = data.has_more;
  }

  await admin
    .from("plaid_items")
    .update({ sync_cursor: cursor, last_synced: new Date().toISOString() })
    .eq("id", item.id);
  return added;
}

export async function syncAllItems(admin: Admin, userId: string) {
  const { data: items } = await admin
    .from("plaid_items")
    .select("id, user_id, item_id, institution_name, access_token_enc, sync_cursor")
    .eq("user_id", userId);

  const results = [];
  for (const item of (items ?? []) as PlaidItemRow[]) {
    try {
      const accounts = await syncItemBalances(admin, item);
      const transactions = await syncItemTransactions(admin, item);
      results.push({ institution: item.institution_name, accounts, new_transactions: transactions });
    } catch (err) {
      results.push({
        institution: item.institution_name,
        error: err instanceof Error ? err.message : "sync failed",
      });
    }
  }
  return results;
}
